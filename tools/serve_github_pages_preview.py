"""Serve a local Pages export with browser-compatible JavaScript MIME types."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Server(ThreadingHTTPServer):
    # The page requests ~40 modules at once; the default queue of 5 refuses some of them.
    request_queue_size = 128


class PreviewHandler(SimpleHTTPRequestHandler):
    # Windows' MIME registry can classify ES modules as text/plain. Chrome
    # rejects that response for module scripts and leaves the builder loading.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        '.mjs': 'application/javascript',
        '.wasm': 'application/wasm',
        '.webp': 'image/webp',  # Python 3.11 calls it unknown, and download managers then take every picture
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', type=Path, default=Path('.scratch'),
                        help='directory to serve (default: .scratch)')
    parser.add_argument('--bind', default='127.0.0.1', help='address to bind')
    parser.add_argument('--port', type=int, default=8770, help='port to serve')
    args = parser.parse_args()
    directory = args.directory.resolve()
    if not directory.is_dir():
        parser.error(f'not a directory: {directory}')
    server = Server(
        (args.bind, args.port), partial(PreviewHandler, directory=str(directory)))
    print(f'Serving {directory} at http://{args.bind}:{args.port}/', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
