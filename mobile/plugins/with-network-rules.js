const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const { mkdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");

/**
 * Android can only allow unencrypted addresses one by one or all together; it has no rule for
 * "devices in my home network". The app therefore checks every address itself: https everywhere,
 * plain http only for private addresses (see src/lib/server-address.ts). Certificates added to the
 * phone by the user or by other apps are not trusted.
 */
const RULES = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

module.exports = function withNetworkRules(config) {
  config = withDangerousMod(config, ["android", (mod) => {
    const folder = path.join(mod.modRequest.platformProjectRoot, "app/src/main/res/xml");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "network_security_config.xml"), RULES);
    return mod;
  }]);
  return withAndroidManifest(config, (mod) => {
    AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults).$["android:networkSecurityConfig"] = "@xml/network_security_config";
    return mod;
  });
};
