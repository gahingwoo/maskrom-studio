#!/bin/sh
# /usr/bin/maskrom-studio, installed by the .deb and .rpm packages. Without
# arguments, or with Chromium's switches, it opens the window; anything else
# is the command line, run by the app's own program as plain Node.
app=/opt/maskrom-studio
case "${1:-}" in
  -h|--help|-v|--version) ;;
  ''|-*) exec "$app/maskrom-studio" "$@" ;;
esac
NODE_OPTIONS='' ELECTRON_RUN_AS_NODE=1 exec "$app/maskrom-studio" "$app/resources/app.asar/build/ai/launcher.js" "$@"
