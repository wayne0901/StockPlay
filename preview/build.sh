#!/bin/sh
# 產生試玩版：preview/build.sh <輸出資料夾>
cd "$(dirname "$0")/.." && mkdir -p "$1" && cp public/*.js public/*.css preview/preview.js "$1" &&
sed '/og:image/d;s#<script src="app.js">#<script src="preview.js"></script><script src="app.js">#' public/index.html > "$1/index.html"
