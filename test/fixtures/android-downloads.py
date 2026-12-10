"""Local-only smoke fixture for Android WebView downloads. See docs/android.md."""
from http.server import BaseHTTPRequestHandler, HTTPServer
html = """<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0} a,button{display:block; box-sizing:border-box; width:100%; text-align:left; height:56px; font-size:20px; padding:10px}</style>
<a href="/same">same-tab HTTP</a>
<a target="_blank" href="/blank">target blank HTTP</a>
<button onclick="window.open('/redirect')">window.open redirect</button>
<button onclick="window.open(URL.createObjectURL(new Blob(['fixture-blob-popup'],{type:'application/octet-stream'})))">popup blob</button>
<button onclick="generate(false)">generated file (download attribute)</button>
<a target="_blank" href="/picker">target blank + picker</a>
<a target="_blank" href="/document">ordinary popup page</a>
<script>
function generate(revoke){
  const url = URL.createObjectURL(new Blob(['fixture-blob-anchor'],{type:'application/octet-stream'}));
  const a = document.createElement('a'); a.href=url; a.download='fixture.txt';
  document.body.appendChild(a); a.click(); a.remove();
  if(revoke) URL.revokeObjectURL(url);
}
</script>"""
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/favicon.ico':
            self.send_error(404); return
        if self.path in ['/', '/document']:
            self.send_response(200)
            self.send_header('Set-Cookie','fixture=yes; Path=/; HttpOnly')
            self.send_header('Content-Type','text/html')
            body=html.encode()
        elif self.path == '/redirect':
            self.send_response(302); self.send_header('Location','/at-end'); body=b''
        elif self.headers.get('Cookie') == 'fixture=yes':
            self.send_response(200)
            self.send_header('Content-Type','application/octet-stream')
            self.send_header('Content-Disposition','attachment; filename="ncc-fixture.txt"')
            body=('fixture-'+self.path[1:]).encode()
        else:
            self.send_error(403); return
        self.send_header('Content-Length', str(len(body)))
        self.end_headers(); self.wfile.write(body)
HTTPServer(('127.0.0.1',8769),Handler).serve_forever()
