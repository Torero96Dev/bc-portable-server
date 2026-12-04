#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ -d "Bondage-College/.git" ]; then
    echo "Fetching latest updates from upstream..."
    git -C Bondage-College pull --ff-only origin master
    echo ""
    echo "=============================================="
    echo " Client updated successfully to latest master!"
    echo "=============================================="
else
    echo "Cloning Bondage Club client via Git sparse-checkout..."
    git clone --depth 1 --filter=blob:none --sparse https://gitgud.io/BondageProjects/Bondage-College.git Bondage-College
    git -C Bondage-College sparse-checkout set BondageClub
    echo ""
    echo "=============================================="
    echo " Client downloaded successfully!"
    echo "=============================================="
fi
