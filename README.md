# Quran Vocab

Offline app for learning Qur'anic Arabic by root. All 1,642 roots of the Qur'an are listed with how often
they occur; you switch on the roots you want to study, and every form of that root that actually occurs in
the Qur'an becomes a flashcard. New forms are learned with multiple choice; once learned they're reviewed by
recall with FSRS spaced repetition (the scheduler Anki uses). Streak + daily goal. No server or account;
optional sync with your own laptop.

## Meaning groups (big roots)

A root with many forms can be split into meaning groups, each with its own notes box and on/off switch.
Forms in a group that's off aren't studied (progress is kept). On the root page: **Paste groups** takes a
block like this (text before the first `##` becomes the root's overview notes):

```
## A. Behind / left behind
forms: خَلْف (khalf), خِلَٰف (khilāf), #7
Notes for this group…

## B. Comes after / takes the place
forms: …
```

Forms can be written in Arabic, transliteration, both, or as `#n` (the n-th form on the root page).
On first paste only the first group is switched on. **Edit groups** lets you rename, reorder or delete
groups and move single forms. In lessons, the answer sheet shows the word's group, with its notes one
tap away, and each group has a **Practice this group** button.

## Get the app on the phone

1. Every push to `main` builds a signed APK in GitHub Actions and attaches it to a new **Release**.
2. On the phone, open the latest release in the repo and download `QuranVocab-1.0.N.apk`.
3. Open the APK. Allow "Install unknown apps" for the browser or My Files if Android asks.
   If Play Protect warns about an unknown developer, choose "Install anyway".
   If Samsung Auto Blocker is on, turn it off for the install.
4. Installing a newer APK over an older one keeps all your data.

The build needs one repo secret: `KEYSTORE_PASSWORD` (Settings > Secrets and variables > Actions).
It unlocks `android/keystore.enc`, the key that signs every build. Keep the password somewhere safe:
a build signed with a different key can't update the installed app (you'd have to export, uninstall,
reinstall and import).

## Laptop: master copy + editing (Windows)

1. Install Node.js LTS from nodejs.org (once).
2. Double-click **Start Quran Vocab.bat** in this folder (or run `npm install` once, then `npm run desk`).
   The window prints the laptop address, the **phone address** and the **pairing code**. Keep it open.
3. Open http://localhost:5179 in your browser. That's the app, with your laptop as the database.
   Everything you change there is saved straight into the data folder.
4. First time only: Windows Firewall asks about Node.js. Allow it on **Private** networks.
   If your home Wi-Fi is marked Public, change it to Private (Settings > Network & internet > Wi-Fi > your network).

Data folder: `C:\Users\<you>\QuranVocabData` (one JSON file per word/root, plus cards, review log and any
conflict copies). Back that folder up (OneDrive, USB) — it is the master copy. To keep it elsewhere:
`set QV_DATA=D:\QuranVocabData` before starting.

## Phone sync

Phone: Settings > Sync with laptop > enter the phone address and pairing code from the laptop window.
After that it syncs by itself when the app opens and after changes, whenever the laptop is reachable
(same Wi-Fi, or Tailscale for anywhere). Both devices can edit. If the same entry was edited on both
before they synced, the newer edit wins and the other version is saved in `conflicts/` and noted on the entry.
Sync is plain HTTP with the pairing code on your home network; use Tailscale rather than public Wi-Fi.

## Moving to a new phone

With laptop sync: install the APK on the new phone and pair it. Everything comes from the laptop.
Without: old phone Settings > Export backup; copy the backup `.json` and the APK over; new phone Settings > Import file.

## Qur'an data

`public/data/` holds the read-only Qur'an dataset: 1,642 roots, every form and occurrence, word-by-word
glosses and Sahih International.
Rebuild it with `tools/build_quran_data.py` (see its header for the three input files).

Credits: morphology from the Quranic Arabic Corpus (corpus.quran.com, GPL); Uthmani text from Tanzil.net
(CC BY-ND 3.0); word-by-word glosses from quran.com's word-by-word data; translation Sahih International.

## Develop

```
npm install
npm run dev            # browser preview
npm run build          # web build used by Android
npm run build:single   # one self-contained HTML file (preview)
```

- `public/data/` is the read-only Qur'an dataset; `tools/build_quran_data.py` rebuilds it.
- Version 3 (roots only) starts from an empty database. The laptop server moves data from older
  versions into an `old-version-…` subfolder of the data folder, and refuses to sync with older app versions.

Don't change `appId` or the Capacitor server hostname/scheme: the app's stored data is tied to them.
