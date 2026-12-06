"""Serve a short live HLS window from a demo or the local booth mix."""
import argparse
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import secrets
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock, Thread
from time import monotonic
from urllib.parse import urlsplit

MAX_CHUNK = 256 * 1024
FORMATS = {"audio/webm": "matroska", "audio/mp4": "mov", "audio/ogg": "ogg"}


def encode(root, name, source, demo=False):
    folder = root / name
    folder.mkdir()
    inputs = ["-re", "-stream_loop", "-1", "-i", str(source)] if demo else [
        "-probesize", "32768", "-analyzeduration", "0", "-f", source, "-i", "pipe:0"
    ]
    return subprocess.Popen([
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "warning", *inputs,
        "-map", "0:a:0", "-ar", "48000", "-ac", "2", "-c:a", "aac", "-b:a", "128k",
        "-f", "hls", "-hls_time", "2", "-hls_list_size", "6", "-hls_delete_threshold", "4",
        "-hls_flags", "delete_segments+temp_file", "-hls_segment_filename", str(folder / "%08d.ts"),
        str(folder / "live.m3u8")
    ], stdin=subprocess.DEVNULL if demo else subprocess.PIPE)


class Station:
    def __init__(self, root, source, origin, token, title):
        self.root = root
        self.origin = origin
        self.title = title
        self.token = token
        self.lock = Lock()
        self.booth = None
        self.demo = encode(root, "demo", source, demo=True)

    def upload(self, session, content_type, audio):
        with self.lock:
            if not self.booth or self.booth[0] != session:
                if self.booth:
                    process = self.booth[1]
                    process.terminate()
                    process.stdin.close()
                    process.wait()
                self.booth = (session, encode(self.root, session, FORMATS[content_type]), 0)
            process = self.booth[1]
            process.stdin.write(audio)
            process.stdin.flush()
            self.booth = (session, process, monotonic())

    def current(self):
        booth = self.booth
        if booth and booth[1].poll() is None and monotonic() - booth[2] < 6:
            if (self.root / booth[0] / "live.m3u8").exists():
                return {"source": "Live booth", "url": f"/{booth[0]}/live.m3u8"}
        return {"source": self.title, "url": "/demo/live.m3u8"}


class Handler(BaseHTTPRequestHandler):
    def __init__(self, *args, station, ingest=False, **kwargs):
        self.station = station
        self.ingest = ingest
        super().__init__(*args, **kwargs)

    def reply(self, payload, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self.ingest:
            self.send_error(404)
            return
        path = urlsplit(self.path).path
        if path == "/":
            self.reply(Path(__file__).with_name("listening-radio.html").read_bytes(), "text/html; charset=utf-8")
            return
        if path == "/station.json":
            self.reply(json.dumps(self.station.current()).encode(), "application/json")
            return
        if not re.fullmatch(r"/(?:demo|[a-f0-9]{32})/(?:live\.m3u8|[0-9]{8}\.ts)", path):
            self.send_error(404)
            return
        try:
            data = (self.station.root / path[1:]).read_bytes()
        except FileNotFoundError:
            self.send_error(404)
            return
        self.reply(data, "application/vnd.apple.mpegurl" if path.endswith(".m3u8") else "video/mp2t")

    def local_booth(self):
        return (self.ingest and self.headers.get("Origin") == self.station.origin
                and self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}")

    def allow_booth(self):
        self.send_header("Access-Control-Allow-Origin", self.station.origin)
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Radio-Key")

    def do_OPTIONS(self):
        if not self.local_booth():
            self.send_error(404)
            return
        self.send_response(204)
        self.allow_booth()
        self.end_headers()

    def do_POST(self):
        if not self.local_booth() or not secrets.compare_digest(self.headers.get("X-Radio-Key", ""), self.station.token):
            self.send_error(404)
            return
        match = re.fullmatch(r"/booth/([a-f0-9]{32})", self.path)
        content_type = self.headers.get_content_type()
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not match or not 0 < length <= MAX_CHUNK or content_type not in FORMATS:
                raise ValueError
            self.connection.settimeout(4)
            chunk = self.rfile.read(length)
            if len(chunk) != length:
                raise ValueError
            self.station.upload(match[1], content_type, chunk)
        except (OSError, ValueError):
            self.send_error(400)
            return
        self.send_response(204)
        self.allow_booth()
        self.end_headers()

    def log_message(self, *_args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("demo", type=Path)
    parser.add_argument("--title", default="Test broadcast")
    parser.add_argument("--port", type=int, default=8830)
    parser.add_argument("--input-port", type=int, default=8831)
    parser.add_argument("--booth-port", type=int, default=8826)
    args = parser.parse_args()
    token = secrets.token_urlsafe(18)
    origin = f"http://127.0.0.1:{args.booth_port}"
    with TemporaryDirectory(prefix="listening-radio-") as staging:
        station = Station(Path(staging), args.demo.resolve(strict=True), origin, token, args.title)
        public = ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, station=station))
        ingest = ThreadingHTTPServer(("127.0.0.1", args.input_port), partial(Handler, station=station, ingest=True))
        Thread(target=ingest.serve_forever, daemon=True).start()
        print(f"Booth: {origin}/club/?radio={args.input_port}.{token}#booth", flush=True)
        try:
            public.serve_forever()
        finally:
            station.demo.terminate()
            if station.booth:
                station.booth[1].terminate()
