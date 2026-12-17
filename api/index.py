import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from server import H


class handler(H):
    """Vercel Python serverless entrypoint wrapping VIVEK MOVIES HTTP handler."""
    pass
