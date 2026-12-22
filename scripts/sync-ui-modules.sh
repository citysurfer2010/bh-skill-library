#!/usr/bin/env bash
# sync-ui-modules.sh [--check] [app…] — copies the shared UI modules (skills/bh-ui-modules) into the apps that use them.
exec node "$(dirname "$0")/../skills/bh-ui-modules/sync.js" "$@"
