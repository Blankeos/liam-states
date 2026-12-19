#!/usr/bin/env python3
"""A (audio) dev helper: accepts WAV uploads from dev/A-audio.html and writes them to /tmp/liam-states-wav/.

    python3 dev/A-wavsink.py            # listens on 127.0.0.1:5181
    POST /<name>.wav   (raw bytes)  ->  /tmp/liam-states-wav/<name>.wav

Then convert, e.g.: ffmpeg -i /tmp/liam-states-wav/1-menu.wav -b:a 128k dev/audio-previews/1-menu.mp3
"""
import os
import re
from http.server import BaseHTTPRequestHandler, HTTPServer

OUT = '/tmp/liam-states-wav'


class Sink(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_POST(self):
        name = os.path.basename(self.path)
        if not re.fullmatch(r'[\w.-]+\.wav', name):
            self.send_response(400); self._cors(); self.end_headers(); return
        n = int(self.headers.get('Content-Length', 0))
        data = self.rfile.read(n)
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, name), 'wb') as f:
            f.write(data)
        self.send_response(200)
        self._cors()
        self.end_headers()
        self.wfile.write(str(len(data)).encode())

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    HTTPServer(('127.0.0.1', 5181), Sink).serve_forever()
