# Listening Club source archive

This snapshot includes the Listening Club UI, Crossbreed UI, Python server, continuous-generation queue, packaged demo assets, and built WASABI catalog/index. The runtime catalog database is included. Raw dataset archives, personal artist-profile cache, model weights, machine-specific SSH trust files, credentials, and runtime render output are omitted.

To preview locally, extract the ZIP, enter the listening-club directory, and run:

    ATLAS_PORT=8824 python3 server.py

Open http://127.0.0.1:8824/club/. For live generation, copy .env.example to .env.local, restrict it with chmod 600, set your provider keys, and restart. Configure a verified RunPod host key and worker to enable live composable blend seeds. See README.md for endpoints and effects of the configuration. The current room draws its sleeves in CSS and Three.js using fictional display names. Static photos, preview audio, fonts, and vendor sources come from the local prototype.

The raw WASABI downloads and build dependencies are needed only to rebuild the packaged indexes.
