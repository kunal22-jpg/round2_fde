"""Local Windows-safe uvicorn launcher (uses SelectorEventLoop for asyncpg TLS stability)."""

from __future__ import annotations

import asyncio
import sys
import uvicorn

async def _serve() -> None:
    config = uvicorn.Config("app.main:app", host="127.0.0.1", port=8000, reload=False, loop="none")
    server = uvicorn.Server(config)
    await server.serve()

if __name__ == "__main__":
    if sys.platform == "win32":
        asyncio.run(_serve(), loop_factory=asyncio.SelectorEventLoop)
    else:
        asyncio.run(_serve())
