package io.github.imattau.nccbrowser

import java.io.File
import java.util.Base64
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class WebViewBlobDownloadTest {
  @Test fun restrictsGeneratedFileToOwningWebOrigin() {
    val page = "https://example.test/report"
    assertTrue(WebViewBlobDownload.accepts(page, "blob:https://example.test/id"))
    assertTrue(WebViewBlobDownload.accepts(page, "blob:https://example.test:443/id"))
    assertFalse(WebViewBlobDownload.accepts(page, "blob:https://example.test:444/id"))
    assertFalse(WebViewBlobDownload.accepts(page, "blob:https://other.test/id"))
    assertFalse(WebViewBlobDownload.accepts(page, "blob:https://user@example.test/id"))
    assertFalse(WebViewBlobDownload.accepts(page, "blob:null/id"))
    assertFalse(WebViewBlobDownload.accepts(page, "https://example.test/id"))
    assertFalse(WebViewBlobDownload.accepts(null, "blob:https://example.test/id"))
    assertTrue(WebViewBlobDownload.accepts("http://site.localhost:24522/view", "blob:http://site.localhost:24522/id"))
    assertFalse(WebViewBlobDownload.accepts("http://site.localhost:24522/view", "blob:http://site.localhost:24523/id"))
  }

  @Test fun savesAcrossChunkBoundaryAndCleansUp() = withFile { file ->
    val bytes = ByteArray(WebViewBlobDownload.CHUNK_BYTES + 37) { it.toByte() }
    val output = mutableListOf<Long>()
    var initialised = false
    var cleaned = false
    val reader = WebViewBlobDownload("blob:https://example.test/id") { script, reply ->
      when {
        "fetch(url" in script -> { initialised = true; reply("null") }
        script.startsWith("delete window") -> { cleaned = true; reply("true") }
        "e.blob.size" in script -> reply(JSONArray(listOf("ok", bytes.size, "application/pdf")).toString())
        else -> {
          val (from, to) = Regex("e.blob.slice\\((\\d+), (\\d+)\\)").find(script)!!.destructured
          val encoded = Base64.getEncoder().encodeToString(bytes.copyOfRange(from.toInt(), to.toInt()))
          reply(JSONArray(listOf("ok", encoded)).toString())
        }
      }
    }
    reader.start()
    assertTrue(initialised)
    assertEquals("application/pdf", reader.save(file) { output.add(it) }.mimeType)
    assertArrayEquals(bytes, file.readBytes())
    assertEquals(bytes.size.toLong(), output.last())
    assertTrue(cleaned)
  }

  @Test fun refusesShortChunkAndCleansUp() = withFile { file ->
    var cleaned = false
    val reader = WebViewBlobDownload("blob:https://example.test/id") { script, reply ->
      when {
        script.startsWith("delete window") -> { cleaned = true; reply("true") }
        "e.blob.size" in script -> reply("""["ok",4,"text/plain"]""")
        else -> reply("""["ok","YQ=="]""")
      }
    }
    try {
      reader.save(file) {}
      fail("truncated file was accepted")
    } catch (error: DownloadTransfer.Failure) {
      assertEquals("the generated file was incomplete", error.reason)
    }
    assertEquals(0L, file.length())
    assertTrue(cleaned)
  }

  @Test fun refusesGoneDocumentAndOversize() = withFile { file ->
    for ((replyText, reason) in listOf(null to "no longer available", """["too-large"]""" to "exceeds 256 MiB")) {
      val reader = WebViewBlobDownload("blob:https://example.test/id") { _, reply -> reply(replyText) }
      try {
        reader.save(file) {}
        fail("unavailable file was accepted")
      } catch (error: DownloadTransfer.Failure) {
        assertTrue(error.reason.contains(reason))
      }
    }
  }

  private fun withFile(body: (File) -> Unit) {
    val file = File.createTempFile("ncc-blob", ".part")
    try { body(file) } finally { file.delete() }
  }
}
