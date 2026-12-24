#!/bin/sh

# This computer only. An iPhone needs the HTTPS address to give motion readings.
python3 -m http.server 5174 --bind 127.0.0.1 --directory site
