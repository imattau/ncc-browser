package io.github.imattau.nccbrowser

import com.sun.net.httpserver.HttpServer
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.URL
import org.junit.Assert.*
import org.junit.Test

class DownloadTransferTest {
  private class Connection(url: URL, private val status: Int, private val headers: Map<String, String> = emptyMap(),
    private val body: String = "") : HttpURLConnection(url) {
    var closed = false
    val sent = mutableMapOf<String, String>()
    override fun connect() {}
    override fun disconnect() { closed = true }
    override fun usingProxy() = false
    override fun getResponseCode() = status
    override fun getInputStream() = ByteArrayInputStream(body.toByteArray())
    override fun getHeaderField(name: String) = headers[name]
    override fun setRequestProperty(key: String, value: String) { sent[key] = value }
  }

  private fun request(url: String) = DownloadRequest(url, null, null, "NCC WebView",
    "https://example.test/", { "session=local-test" }, false, false, 0)

  private fun withFile(block: (File) -> Unit) {
    val file = File.createTempFile("ncc-test", ".part")
    try { block(file) } finally { file.delete() }
  }

  @Test fun keepsSameOriginSessionThroughRelativeRedirect() = withFile { file ->
    val seen = mutableListOf<Connection>()
    val requestedCookies = mutableListOf<String>()
    val request = request("https://example.test/start").copy(cookieFor = { requestedCookies.add(it); "session=local-test" })
    val response = DownloadTransfer.fetch(request, file, {}) { url ->
      val connection = when (url.path) {
        "/start" -> Connection(url, 302, mapOf("Location" to "/export"))
        "/export" -> Connection(url, 200, mapOf("Content-Length" to "4",
          "Content-Type" to "text/plain", "Content-Disposition" to "attachment; filename=test.txt"), "data")
        else -> error(url.path)
      }
      seen.add(connection)
      if (url.path == "/export") {
        // Model a real endpoint: a replay without the WebView cookie or UA gets a 403.
        object : HttpURLConnection(url) {
          override fun connect() {}
          override fun disconnect() { connection.disconnect() }
          override fun usingProxy() = false
          override fun setRequestProperty(key: String, value: String) { connection.setRequestProperty(key, value) }
          override fun getResponseCode() = if (connection.sent["Cookie"] == "session=local-test" &&
            connection.sent["User-Agent"] == "NCC WebView") 200 else 403
          override fun getHeaderField(name: String) = connection.getHeaderField(name)
          override fun getInputStream() = connection.inputStream
        }
      } else connection
    }
    assertEquals(listOf("https://example.test/start", "https://example.test/export"), requestedCookies)
    assertEquals("data", file.readText())
    assertEquals("attachment; filename=test.txt", response.disposition)
    assertTrue(seen.all { it.closed && it.sent["Referer"] == "https://example.test/" })
  }

  @Test fun authenticatedDownloadCompletesOverHttp() = withFile { file ->
    val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    server.createContext("/start") { exchange ->
      exchange.responseHeaders.add("Location", "/export")
      exchange.sendResponseHeaders(302, -1)
      exchange.close()
    }
    server.createContext("/export") { exchange ->
      if (exchange.requestHeaders.getFirst("Cookie") != "session=local-test" ||
        exchange.requestHeaders.getFirst("User-Agent") != "NCC WebView") {
        exchange.sendResponseHeaders(403, -1)
        exchange.close()
      } else {
        val payload = "exported test file".toByteArray()
        exchange.responseHeaders.add("Content-Type", "text/plain")
        exchange.sendResponseHeaders(200, payload.size.toLong())
        exchange.responseBody.use { it.write(payload) }
      }
    }
    server.start()
    try {
      val url = "http://127.0.0.1:${server.address.port}/start"
      assertThrows(DownloadTransfer.Failure::class.java) {
        DownloadTransfer.fetch(request(url).copy(cookieFor = null), file, {})
      }
      val bytes = mutableListOf<Long>()
      DownloadTransfer.fetch(request(url), file, { bytes.add(it) })
      assertEquals("exported test file", file.readText())
      assertEquals(file.length(), bytes.last())
    } finally {
      server.stop(0)
    }
  }

  @Test fun dropsCredentialsOnCrossOriginRedirect() = withFile { file ->
    val seen = mutableListOf<Connection>()
    DownloadTransfer.fetch(request("https://example.test/start"), file, {}) { url ->
      (if (url.host == "example.test") Connection(url, 302, mapOf("Location" to "https://cdn.test/export"))
      else Connection(url, 200, body = "file")).also { seen.add(it) }
    }
    assertEquals("session=local-test", seen[0].sent["Cookie"])
    assertFalse(seen[1].sent.containsKey("Cookie"))
    assertFalse(seen[1].sent.containsKey("Referer"))
    assertEquals("file", file.readText())
  }

  @Test fun reportsHttpErrorAndDisconnects() = withFile { file ->
    lateinit var seen: Connection
    val error = assertThrows(DownloadTransfer.Failure::class.java) {
      DownloadTransfer.fetch(request("https://example.test/export"), file, {}) { url ->
        Connection(url, 403).also { seen = it }
      }
    }
    assertEquals("server returned HTTP 403", error.reason)
    assertTrue(seen.closed)
  }

  @Test fun doesNotMarkTruncatedResponseSuccessful() = withFile { file ->
    assertThrows(DownloadTransfer.Failure::class.java) {
      DownloadTransfer.fetch(request("https://example.test/export"), file, {}) { url ->
        Connection(url, 200, mapOf("Content-Length" to "10"), "bad")
      }
    }
  }

  @Test fun torRelativeRedirectStaysOnItsLoopbackListener() = withFile { file ->
    val seen = mutableListOf<URL>()
    val request = request("http://site.localhost:9002/files/start").copy(tor = true, proxyPort = 9002)
    assertThrows(DownloadTransfer.Failure::class.java) {
      DownloadTransfer.fetch(request, file, {}) { url ->
        seen.add(url)
        Connection(url, 302, mapOf("Location" to if (seen.size == 1) "export" else "https://example.test/file"))
      }
    }
    assertEquals(2, seen.size)
    assertTrue(seen.all { it.host == "127.0.0.1" && it.port == 9002 && it.path == "/__ncc/fetch" })
    assertTrue(seen[1].query.endsWith("%2Ffiles%2Fexport"))
  }

  @Test fun documentOriginDoesNotExposeQueriesOrCrossOriginCredentials() {
    assertEquals("https://example.test/", DownloadTransfer.documentOrigin("https://example.test/private?key=a", "https://example.test/file"))
    assertNull(DownloadTransfer.documentOrigin("https://example.test", "https://other.test/file"))
    assertNull(DownloadTransfer.documentOrigin("https://example.test", "http://example.test/file"))
    assertNull(DownloadTransfer.documentOrigin("https://example.test:9001", "https://example.test:9002/file"))
  }

  @Test fun concurrentCompletionsCannotReplaceTheActiveSave() {
    val queue = DownloadSaveQueue<String>()
    queue.offer("first")
    assertEquals("first", queue.next())
    queue.offer("second")
    queue.offer("third")
    assertNull(queue.next())
    assertEquals("first", queue.active)
    queue.complete()
    assertEquals("second", queue.next())
    queue.complete()
    assertEquals("third", queue.next())
    queue.complete()
    assertNull(queue.next())
  }
}
