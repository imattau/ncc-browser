package io.github.imattau.nccbrowser

import java.io.File
import java.net.URL
import java.util.Base64
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/**
 * Read a page-generated object URL only in its owning WebView. The renderer
 * returns bounded slices to native code; no JavaScript-to-native bridge or
 * native network request is exposed to the page.
 */
internal class WebViewBlobDownload(
  private val url: String,
  private val evaluate: (String, (String?) -> Unit) -> Unit,
) {
  private val key = JSONObject.quote("__nccBlob_" + UUID.randomUUID())
  private val quotedUrl = JSONObject.quote(url)

  companion object {
    internal const val CHUNK_BYTES = 128 * 1024
    internal const val MAX_BYTES = 256L * 1024 * 1024
    internal fun accepts(page: String?, blob: String): Boolean {
      if (page == null || !blob.startsWith("blob:")) return false
      return DownloadTransfer.documentOrigin(page, blob.substring(5)) != null &&
        runCatching { URL(blob.substring(5)).userInfo == null }.getOrDefault(false)
    }
  }

  // Start immediately on the UI thread: generators often revoke the URL after a click.
  fun start() {
    evaluate("""(() => {
      const key = $key, url = $quotedUrl;
      if (!url.startsWith('blob:') || new URL(url).origin !== location.origin) return;
      const entry = window[key] = {busy: true};
      setTimeout(() => { if (window[key] === entry) delete window[key]; }, 360000);
      fetch(url, {redirect: 'error'}).then(response => {
        if (!response.ok) throw Error();
        return response.blob();
      }).then(blob => {
        if (blob.size > $MAX_BYTES) { entry.error = 'too-large'; return; }
        entry.blob = blob;
      }).catch(() => { entry.error = 'unavailable'; }).finally(() => { entry.busy = false; });
    })()""") {}
  }

  fun save(file: File, progress: (Long) -> Unit): DownloadTransfer.Response {
    try {
      val meta = awaitValue("""(() => {
        const e = window[$key];
        if (!e) return ['unavailable'];
        if (e.busy) return ['wait'];
        return e.blob ? ['ok', e.blob.size, e.blob.type] : [e.error || 'unavailable'];
      })()""")
      val size = meta.optLong(1, -1)
      if (size < 0 || size > MAX_BYTES) throw DownloadTransfer.Failure("invalid generated file size")
      file.outputStream().use { output ->
        var offset = 0L
        var lastReport = System.nanoTime()
        while (offset < size) {
          val end = (offset + CHUNK_BYTES).coerceAtMost(size)
          val chunk = awaitValue("""(() => {
            const e = window[$key];
            if (!e || !e.blob) return ['unavailable'];
            if (e.offset !== $offset) {
              e.offset = $offset; e.chunk = null; e.busy = true;
              const reader = new FileReader();
              reader.onload = () => {
                const data = String(reader.result);
                e.chunk = data.slice(data.indexOf(',') + 1);
                e.busy = false;
              };
              reader.onabort = reader.onerror = () => { e.error = 'unavailable'; e.busy = false; };
              reader.readAsDataURL(e.blob.slice($offset, $end));
            }
            if (e.error) return [e.error];
            return e.busy ? ['wait'] : ['ok', e.chunk];
          })()""")
          val encoded = chunk.optString(1)
          val count = (end - offset).toInt()
          if (encoded.length != ((count + 2) / 3) * 4) {
            throw DownloadTransfer.Failure("the generated file was incomplete")
          }
          val bytes = runCatching { Base64.getDecoder().decode(encoded) }.getOrNull()
          if (bytes == null || bytes.size != count) throw DownloadTransfer.Failure("the generated file was incomplete")
          output.write(bytes)
          offset = end
          val now = System.nanoTime()
          if (offset == size || now - lastReport >= 250_000_000L) {
            progress(offset)
            lastReport = now
          }
        }
        if (size == 0L) progress(0)
      }
      return DownloadTransfer.Response(meta.optString(2).takeIf { it.length in 1..255 }, null)
    } finally {
      evaluate("delete window[$key]") {}
    }
  }

  private fun awaitValue(script: String): JSONArray {
    val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(25)
    while (System.nanoTime() < deadline) {
      val latch = CountDownLatch(1)
      var raw: String? = null
      evaluate(script) { raw = it; latch.countDown() }
      if (!latch.await(5, TimeUnit.SECONDS)) break
      val value = raw?.let { runCatching { JSONArray(it) }.getOrNull() }
      when (value?.optString(0)) {
        "ok" -> return value
        "wait" -> Thread.sleep(24)
        "too-large" -> throw DownloadTransfer.Failure("the generated file exceeds 256 MiB")
        else -> throw DownloadTransfer.Failure("the page-generated file is no longer available; reopen it and try again")
      }
    }
    throw DownloadTransfer.Failure("the page-generated file timed out")
  }
}
