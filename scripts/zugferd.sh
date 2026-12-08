#!/usr/bin/env bash
# The ZUGFeRD / Factur-X fixtures (scripts/zugferd-fixtures.js), checked twice:
#
# 1. veraPDF checks every PDF against PDF/A-3B;
# 2. KoSIT checks the XML read back out of each PDF: the XRECHNUNG profile with
#    the XRechnung configuration, the EN 16931 profile with the CII schema and
#    the CEN Schematron of the same configuration (scripts/kosit.sh).
#
# A PDF veraPDF does not pass, or an XML KoSIT does not accept, fails this
# script.
#
# Needs Java 11 or later. veraPDF is downloaded once into $VERAPDF_CACHE
# (default .verapdf/), pinned by version and SHA-256, and installed there
# without a prompt.
#
#   pnpm zugferd:validate
set -euo pipefail

VERAPDF_VERSION=1.30.3
VERAPDF_SHA256=b512bf24945503a33fc10738ecffc1f2dccaaf8593a448e94ee9ac86a9559a59

root="$(cd "$(dirname "$0")/.." && pwd)"
cache="${VERAPDF_CACHE:-$root/.verapdf}"
mkdir -p "$cache"

sha256() {
	if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

installer="$cache/verapdf-greenfield-$VERAPDF_VERSION-installer.zip"
if [ ! -f "$installer" ] || [ "$(sha256 "$installer")" != "$VERAPDF_SHA256" ]; then
	curl -fsSL --retry 3 -o "$installer.part" \
		"https://software.verapdf.org/releases/${VERAPDF_VERSION%.*}/verapdf-greenfield-$VERAPDF_VERSION-installer.zip"
	mv "$installer.part" "$installer"
fi
if [ "$(sha256 "$installer")" != "$VERAPDF_SHA256" ]; then
	echo "zugferd: $installer does not match its pinned SHA-256" >&2
	exit 1
fi

# The installer is IzPack; an automated installation takes its answers from a
# file. The command line only, no GUI, documentation or plugins.
verapdf="$cache/verapdf-$VERAPDF_VERSION"
if [ ! -x "$verapdf/verapdf" ]; then
	rm -rf "$verapdf" "$cache/installer"
	mkdir -p "$cache/installer"
	unzip -q "$installer" -d "$cache/installer"
	cat >"$cache/installer/auto-install.xml" <<EOF
<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<AutomatedInstallation langpack="eng">
  <com.izforge.izpack.panels.htmlhello.HTMLHelloPanel id="welcome"/>
  <com.izforge.izpack.panels.target.TargetPanel id="install_dir">
    <installpath>$verapdf</installpath>
  </com.izforge.izpack.panels.target.TargetPanel>
  <com.izforge.izpack.panels.packs.PacksPanel id="sdk_pack_select">
    <pack index="0" name="veraPDF GUI" selected="false"/>
    <pack index="1" name="veraPDF CLI" selected="true"/>
    <pack index="2" name="veraPDF Documentation" selected="false"/>
    <pack index="3" name="veraPDF Sample Plugins" selected="false"/>
  </com.izforge.izpack.panels.packs.PacksPanel>
  <com.izforge.izpack.panels.install.InstallPanel id="install"/>
  <com.izforge.izpack.panels.finish.FinishPanel id="finish"/>
</AutomatedInstallation>
EOF
	java -jar "$cache/installer/verapdf-greenfield-$VERAPDF_VERSION/verapdf-izpack-installer-$VERAPDF_VERSION.jar" \
		"$cache/installer/auto-install.xml"
fi
if [ ! -x "$verapdf/verapdf" ]; then
	echo "zugferd: veraPDF did not install into $verapdf" >&2
	exit 1
fi

out="$cache/run"
rm -rf "$out"
node "$root/scripts/zugferd-fixtures.js" "$out"

# 1. PDF/A-3B. veraPDF prints PASS or FAIL per file, and with --verbose the
# rules a failing file breaks.
failed=0
total=0
"$verapdf/verapdf" --flavour 3b --format text --verbose "$out"/pdf/*.pdf \
	</dev/null >"$out/verapdf.log" 2>&1 || true
cat "$out/verapdf.log"
for pdf in "$out"/pdf/*.pdf; do
	total=$((total + 1))
	if grep -q "^PASS $pdf" "$out/verapdf.log"; then
		echo "PDF/A-3B  $(basename "$pdf")"
	else
		echo "NOT PDF/A-3B  $(basename "$pdf")"
		failed=$((failed + 1))
	fi
done
if [ "$failed" -gt 0 ]; then
	echo "zugferd: $failed of $total PDFs are not PDF/A-3B" >&2
	exit 1
fi
echo "zugferd: all $total PDFs are PDF/A-3B"

# 2. The embedded XML, by profile.
if compgen -G "$out/xml/xrechnung/*.xml" >/dev/null; then
	KOSIT_RUN="$out/kosit-xrechnung" "$root/scripts/kosit.sh" "$out"/xml/xrechnung/*.xml
fi
if compgen -G "$out/xml/en16931/*.xml" >/dev/null; then
	KOSIT_RUN="$out/kosit-en16931" "$root/scripts/kosit.sh" --en16931 "$out"/xml/en16931/*.xml
fi
echo "zugferd: every embedded XML accepted"
