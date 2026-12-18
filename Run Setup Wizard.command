#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$DIR" || exit 1
python3 "$DIR/setup.py"
echo ""
read -n 1 -s -r -p "Press any key to close this window..."
echo ""
