#!/usr/bin/env bash
cd "$(dirname "$0")"
chmod +x ./server-linux
./server-linux "$@"
exit_code=$?

if [ $exit_code -ne 0 ] && [ $exit_code -ne 130 ]; then
    echo ""
    echo "[Server exited with error code $exit_code]"
    read -rp "Press Enter to exit..."
fi

