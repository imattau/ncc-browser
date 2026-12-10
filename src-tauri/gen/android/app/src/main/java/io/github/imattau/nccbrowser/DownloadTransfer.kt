package io.github.imattau.nccbrowser

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** The browser's request context, not a global cookie jar. Never persisted. */
internal data class DownloadRequest(
  val url: String,
  val mimeType: String?,
  val disposition: String?,
  val userAgent: String?,
  val referer: String?,
  val cookieFor: ((String) -> String?)?,
  val ephemeral: Boolean,
  val tor: Boolean,
  val proxyPort: Int,
  val blob: WebViewBlobDownload? = null,
)

internal object DownloadTransfer {
  data class Response(val mimeType: String?, val disposition: String?)

  class Failure(val reason: String) : IOException(reason)

  private fun isWeb(url: URL): Boolean = url.protocol == "http" || url.protocol == "https"

  private fun port(url: URL): Int = if (url.port == -1) url.defaultPort else url.port

  private fun sameOrigin(first: URL, second: URL): Boolean =
    first.protocol == second.protocol && first.host.equals(second.host, ignoreCase = true) &&
      port(first) == port(second)

  /** Send profile cookies only for a download from the page's own origin. */
  fun documentOrigin(page: String?, target: String): String? {
    if (page == null) return null
    return runCatching {
      val source = URL(page)
      val destination = URL(target)
      if (!isWeb(source) || !sameOrigin(source, destination)) null
      else URL(source.protocol, source.host, source.port, "/").toExternalForm()
    }.getOrNull()
  }

  fun fetch(
    request: DownloadRequest,
    destination: File,
    onProgress: (Long) -> Unit,
    connect: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection },
  ): Response {
    val original = runCatching { URL(request.url) }.getOrElse {
      throw Failure("this link is not a downloadable web address")
    }
    var current = original
    repeat(11) { hop ->
      if (!isWeb(current) || current.userInfo != null) throw Failure("unsupported download address")
      val virtual = current.host.endsWith(".localhost", ignoreCase = true)
      // Never fall back to a direct connection for a Tor download; keep virtual
      // links on the originating tab's listener, including across redirects.
      if (request.tor && !virtual) throw Failure("download would leave the Tor connection")
      if (virtual && (request.proxyPort <= 0 || current.port != request.proxyPort)) {
        throw Failure("the browser connection is unavailable")
      }
      if (!virtual && original.protocol == "https" && current.protocol != "https") {
        throw Failure("download redirected to an insecure address")
      }
      val transport = if (virtual) {
        val encoded = URLEncoder.encode(current.toExternalForm().substringBefore('#'), "UTF-8")
        URL("http://127.0.0.1:${request.proxyPort}/__ncc/fetch?u=$encoded")
      } else {
        current
      }
      val connection = connect(transport)
      try {
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 15_000
        connection.readTimeout = 60_000
        request.userAgent?.let { connection.setRequestProperty("User-Agent", it) }
        if (sameOrigin(original, current)) {
          request.referer?.let { connection.setRequestProperty("Referer", it) }
          request.cookieFor?.invoke(current.toExternalForm())?.let { connection.setRequestProperty("Cookie", it) }
        }
        val status = connection.responseCode
        if (status in setOf(301, 302, 303, 307, 308)) {
          val location = connection.getHeaderField("Location")?.takeIf { it.isNotBlank() }
            ?: throw Failure("the server did not provide a redirect address")
          if (hop == 10) throw Failure("too many redirects")
          current = runCatching { URL(current, location) }.getOrElse {
            throw Failure("the server provided an invalid redirect")
          }
          return@repeat
        }
        if (status !in 200..299) throw Failure("server returned HTTP $status")
        if (status == 206) throw Failure("the server returned only part of the file")

        // Android may transparently decompress a response. Only compare the body
        // to Content-Length when that length describes the bytes being copied.
        val encoding = connection.getHeaderField("Content-Encoding")
        val expected = connection.getHeaderField("Content-Length")?.toLongOrNull()
          ?.takeIf { encoding.isNullOrBlank() || encoding.equals("identity", ignoreCase = true) }
        val bytes = connection.inputStream.use { input ->
          destination.outputStream().use { output ->
            var total = 0L
            var lastReport = System.nanoTime()
            val buffer = ByteArray(64 * 1024)
            while (true) {
              val count = input.read(buffer)
              if (count == -1) break
              if (count == 0) continue
              output.write(buffer, 0, count)
              total += count
              val now = System.nanoTime()
              if (now - lastReport >= 250_000_000L) {
                onProgress(total)
                lastReport = now
              }
            }
            total
          }
        }
        if (expected != null && bytes != expected) throw Failure("the download ended before the whole file arrived")
        onProgress(bytes)
        return Response(connection.contentType, connection.getHeaderField("Content-Disposition"))
      } finally {
        connection.disconnect()
      }
    }
    throw Failure("too many redirects")
  }
}

/** Only one system picker (or its save operation) can own a result at a time. */
internal class DownloadSaveQueue<T : Any> {
  private val waiting = ArrayDeque<T>()
  var active: T? = null
    private set

  fun offer(value: T) { waiting.addLast(value) }

  fun next(): T? {
    if (active != null) return null
    return waiting.removeFirstOrNull()?.also { active = it }
  }

  fun complete() { active = null }
}
