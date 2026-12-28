# Mitra on your phone

This is the Android app for your own Mitra. It shows the same chats, tasks and files as the website, because both talk to the same Mitra.

Everything here is free. You do not need the Play Store, an Expo account or a paid service.

## Install the app

You need an Android phone with Android 8 or newer, and your Mitra must already be online (see the main README).

1. Copy the file `mitra.apk` to your phone, for example with a USB cable, Google Drive or a message to yourself.
2. Tap the file on the phone.
3. Android asks whether this app may install other apps. Allow it for the app you opened the file with. You can switch it off again afterwards.
4. Tap **Install**. Android may say that it does not know the developer. That is normal for an app that does not come from the Play Store.

## Connect it to your Mitra

1. Create your account on the website first. The app cannot create accounts.
2. Open the app and enter the address you use in the browser, for example `my-mitra.vercel.app`.
3. Enter the same email and password as on the website.

**Use the main address of your project.** Vercel also shows long addresses for single versions. Those are usually protected by Vercel, and then the app cannot open them.

### Mitra on your own computer

The app can also reach a Mitra that runs on your computer, when phone and computer are in the same Wi-Fi. Enter the address of the computer, for example `192.168.1.20:3000`.

This connection is not encrypted, so use it only in your own Wi-Fi. For every other address the app insists on `https`.

## Good to know

- Your sign-in is kept in the encrypted storage of the phone. **Settings, Sign out** removes it.
- Lost your phone? Open the website, then **Settings, Security**, and sign out that device.
- A task goes on while you look at another chat. The app has no notifications, so open it to see whether Mitra needs your OK.
- Keys for AI models, memories and usage are managed on the website.

## If something does not work

| What you see | What to do |
|---|---|
| "There is no Mitra at this address" | Check the spelling. Copy the address from the browser. |
| "This address forwards to another page" | Use the main address of your project, not one of the long ones. |
| "Nobody has an account on this Mitra yet" | Open the website once and create your account. |
| "No connection" | Check the internet on the phone, then the address. |
| Android says "App not installed" | Remove the older Mitra app first, then install again. |

## Build the app yourself (free)

You only need this if you want to change the app.

1. Install [Node.js](https://nodejs.org) 22 or newer and [Android Studio](https://developer.android.com/studio). Open Android Studio once, so that it installs the Android SDK. Install Java 17 as well, for example [Eclipse Temurin 17](https://adoptium.net).
2. Open a terminal in this folder (`mobile`) and run:

   ```bash
   npm ci
   ```

   ```bash
   npx expo prebuild --platform android
   ```

   ```bash
   cd android && ./gradlew assembleRelease
   ```

   On Windows, write `gradlew.bat assembleRelease` in the last command.
3. The first build takes a while. The finished app is `android/app/build/outputs/apk/release/app-release.apk`.

If the build says that it cannot find the Android SDK, open the new `android` folder once in Android Studio. It then saves the right path by itself. Run the last command again.

### Your own signing key (optional)

Android only updates an app when the new version is signed with the same key. The ready-made `mitra.apk` was signed with a throwaway key, and your own builds use a test key. So remove the old app before you install your own build.

To keep one key for good, create it once and store it outside this folder:

```bash
keytool -genkeypair -keystore ~/mitra.jks -storetype PKCS12 -alias mitra -keyalg RSA -keysize 3072 -validity 10000
```

Before you build, set `MITRA_KEYSTORE` to the full path of this file and `MITRA_KEYSTORE_PASSWORD` to its password. Never upload the file or the password to GitHub.

### Try the screens without a phone

```bash
npm run web
```

This opens the app in the browser for a quick look at the design. Signing in works only in the phone app, because Mitra does not answer apps on other websites.

## For developers

- Expo SDK 58, React Native 0.88, TypeScript. Screens are in `src/app`, everything else in `src/components` and `src/lib`.
- The types and the live-progress logic come from `../src/shared`, so keep this folder next to `src`.
- `src/lib/server-address.ts` decides which addresses are allowed. Android has no rule for "only my home network", so `plugins/with-network-rules.js` permits unencrypted connections in general and the app itself refuses them for every address that is not private.
- `react-native-reanimated`, `react-native-worklets` and `react-native-gesture-handler` arrive with Expo Router but are not used. `package.json` keeps them out of the Android build.
