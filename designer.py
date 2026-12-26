"""Start the local Flow Designer editor."""

from flow_designer.server import create_server, main

__all__ = ["create_server", "main"]

if __name__ == "__main__":
    main()
