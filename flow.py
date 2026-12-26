"""Run the Flow Designer command-line tools."""

from flow_designer.cli import main, request

__all__ = ["main", "request"]

if __name__ == "__main__":
    raise SystemExit(main())
