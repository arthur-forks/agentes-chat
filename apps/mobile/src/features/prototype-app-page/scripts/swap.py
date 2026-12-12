import sys, zipfile
src, bundle, out = sys.argv[1:4]
with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, "w") as zout:
    for item in zin.infolist():
        if item.filename.startswith("META-INF/") and item.filename.split(".")[-1] in ("SF", "RSA", "DSA", "EC", "MF"):
            continue
        data = open(bundle, "rb").read() if item.filename == "assets/index.android.bundle" else zin.read(item.filename)
        info = zipfile.ZipInfo(item.filename, date_time=item.date_time)
        info.compress_type = item.compress_type
        info.external_attr = item.external_attr
        zout.writestr(info, data)
    print("entries", len(zin.infolist()))
