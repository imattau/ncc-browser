# Nostr Navigator for Android

## 0.48.21

- Downloads that need a browser session now keep same-origin cookies and the browser user agent.
- Overlapping downloads take turns opening the Android save picker.
- Incomplete transfers no longer appear as saved files, and failure messages say what went wrong.

## 0.48.20

- Save a website, Nostr site or NCC site as an app from the browser menu. Its
  Android home-screen shortcut opens the site in a full-screen app-style view
  without browser controls.
- This opens the original site in Navigator's web view; offline PWA support is
  not included.

## 0.48.10

- No Android app changes. This patch fixes account setup recovery in the desktop
  White Noise companion.

## 0.48.5

- Fixed the toolbar flickering when you reverse scroll direction mid-gesture during
  a slow scroll.

## 0.48.4

- No Android app changes. This release fixes the desktop White Noise companion.

## 0.48.2

- No Android app changes. This release fixes Windows desktop packaging.

## 0.48.1

- No Android app changes. The desktop White Noise companion is bundled and updated in
  this release.

## 0.47.29

- No Android changes. This release adds an identity check to the desktop browser-control
  MCP.

## 0.47.28

- No changes to the Android app. This release adds a sidebar and a bookmarks toolbar
  to the desktop app.

## 0.47.27

- Identity sync no longer stops for good when one relay does not answer. If no relay
  returns a copy of your list, at least half of them must answer, and the error names
  those that did not.
- Moving the identity list to a new default identity no longer needs every relay when
  the old list has been found.

## 0.47.26

- Removing an identity now sticks. Choose to remove it from this phone only, or also
  stop syncing it everywhere. Other devices ask before deleting their copy. Update all
  your devices, because older versions can add a removed key back for a time.
- The identity that protects your synced list cannot be removed while identity sync
  is on.
- A valid Nostr Wallet Connect address is now accepted even when the pasted text has
  quotes, a label, spaces or hidden characters.

## 0.47.25

- Identity sync is now an optional, separately encrypted part of the sync vault. It is
  off by default; changing the key that signs the vault requires an explicit migration.

## 0.47.24

- No Android changes. This version keeps Android in step with the desktop release,
  which adds guided publishing.

## 0.47.23

- The Monero wallet catches up much sooner. Wallets you create now start scanning about
  a week back instead of about two years. Wallets created earlier keep their saved
  starting point.
- A long scan saves its progress about every 90 seconds, so closing the app no longer
  loses all of it. The first scan now shows its progress too.
- To restore a wallet, enter roughly when you created it. Scanning starts a month
  before that date. If you are not sure, pick an earlier date. You can still enter a
  block height instead.

## 0.47.22

- Links that belong to an installed app, such as a Zapstore listing, now open in it
  when you tap them from another site. Private and Tor tabs keep links in the browser.
  This needs Android 11 or later. To see the web page instead, press and hold the link
  and open it in a new tab.
- The toolbar hides as you scroll down a page and comes back as you scroll up.
- Opening another app from a link no longer changes the address shown for the page.

## 0.47.21

- Pages receive `accountsChanged` when you switch or remove the active signer. Sites
  can listen with `window.nostr.on('accountsChanged', listener)` and unsubscribe with
  `off`; this also works on NCC pages served through the browser's local proxy.

## 0.47.20

- Tor tabs no longer tell sites which app you are using. They report an ordinary Chrome
  browser and US English, without the app's name or your phone's model.
- This does not make a Tor tab look like Tor Browser: a page's own scripts can still
  tell it apart, and some parts of a page can still see your language.
- Other tabs are unchanged.

## 0.47.19

- Long-press a link to open it in a new tab. The page you are reading stays put, and
  **Switch** takes you to the new tab. You can also open it in a private tab, copy it,
  share it, share it to Nostr or download it.
- Long-press a picture to open or download it. Email addresses and phone numbers can be
  opened in another app or copied.
- Private tabs only open links privately. Tor tabs offer no downloads outside Tor.
- Fixed a fault that kept the app's local proxy ports from reaching the page view, which
  could stop `ncc://` links on ordinary websites from opening.
- Closing a tab in the switcher no longer moves you to a different tab.

## 0.47.18

- No changes for Android. This release fixes a startup crash in the desktop app.

## 0.47.17

- Lightning payments now show the invoice amount, network, expiry and description for
  review before sending. Invalid and expired invoices are refused.
- Sending and receiving Lightning payments now use in-app steps. You can scan an
  invoice QR code, and a receive invoice shows its amount and expiry when available.
- Wallet type controls are now aligned icon buttons with accessible names; Android
  touch targets meet the 48dp minimum.
- The Lightning connection URI stays masked unless you reveal it.

## 0.47.16

- Pull-to-refresh on a page now shows what it is doing, and no longer reloads from a
  quick flick. Pull down, hold until it says **Release to refresh**, then let go.
  Slide back up before letting go to cancel. The tab switcher works the same way.
- Pages that scroll a panel of their own, handle dragging themselves (such as maps), or
  turn pull-to-refresh off are no longer reloaded by a downward drag.

## 0.47.15

- Named nsite addresses now open. Version 0.47.14 said they did, but they failed to
  load.
- nsite addresses typed with a 64-character key open too.
- A page that fails to load is no longer blamed on its certificate unless that was the
  problem.

## 0.47.14

- Saving passwords works on many more sites, including after changing a password.
- Tap a login field to see your saved accounts in a sheet above the address bar.
- The prompt to save a login uses that sheet too, so the page stays in view. It shows
  progress and the result, and a failed save can be tried again.
- Filling no longer types into signup, search or hidden fields, and works when a site
  asks for your username first.
- Saving from the password editor now shows progress.
- Security: embedded frames can no longer prompt you to save a login for the page
  around them.
- nsite addresses in the NIP-5A named-site form now open.

## 0.47.13

- Deleting a password now asks you to confirm first.
- A spinner shows while the delete runs, which can take a few seconds.
- A message with an icon then shows whether it was deleted, is waiting to sync with
  relays, or failed and why.

## 0.47.12

- Password lists can now grow past the old storage limit. The app adds more encrypted
  storage as needed, and you still see one list.
- **Update all your devices to 0.47.12.** Versions before 0.47.11 do not show logins
  stored in the added space. 0.47.11 shows them, but can undo how a login was moved,
  which may stop that part of the list syncing to some relays.
- If "pending relay sync" never clears, check your relays. A login that is being moved
  keeps its old copy until every relay accepts the new one.

## 0.47.11

- Fixed importing an nsec into a local identity. Import now responds immediately and
  shows progress and errors while the key is being processed.
- Fixed deleting logins when the password vault is full.
- Fixed password edits and deletes made on Android being undone by an older desktop
  copy. If a deleted login came back, delete it again.
- Saved passwords now appear without waiting for relays. Sync continues in the
  background, and the synced vault is kept on the device for the next restart.
- Added reading and updating of password vaults stored in several parts, to prepare
  for longer password lists. The storage limit has not increased yet.
- Update your other devices too: older versions can still undo or refuse deletions.

## 0.47.10

- Private NCC-05 records can now be opened with the active local identity. Android also
  reads NCC-02 anchors without requiring a public `k` tag; private transport pins stay
  inside the encrypted locator.

## 0.47.9

- Maintenance release with no Android-specific changes.

## 0.47.8

- Maintenance release with no Android-specific changes.

## 0.47.7

- Maintenance release with no Android-specific changes.

## 0.47.6

- Maintenance release with no Android-specific changes.

## Improved in 0.47.5

- Pull-to-refresh now shows progress and completion feedback. Swiping a tab card to
  close it displays a close cue and slide-away animation.

## 0.47.4

- Maintenance release with no Android-specific changes.

## New in 0.47.3

- Swipe down on a page or in the tab switcher to reload the active page. Swipe a tab
  card left or right to close it.

## Fixes in 0.47.2

- Fixed links from other apps being lost while the browser starts or resumes.

## Fixes in 0.47.1

- Fixed identity settings failing to show saved additional signers, including after
  importing an nsec.

## New in 0.46.0

- Signer selection shows profile images and usernames when available, with a shortened
  npub beneath the name. Missing profile data falls back to the npub and an initial.
- Profile metadata is cached and refreshed from configured relays in the background.

## New in 0.45.0

- The toolbar now shows the active signer's Nostr profile avatar. Tap it to open the
  browser menu; long-press it to choose another signer when multiple identities are
  available.
- Fixed the site information panel's Android crash and saved tab closures immediately.

## Fixes in 0.44.4

- Viewing an `ncc://` site you don't own now offers a "Message this owner via White
  Noise" action in the site info panel, matching the desktop build.
- Fixed two bugs that could crash the site info panel with a `ReferenceError`
  (`kindOf`, `shortId` were never wired through).

## Fixes in 0.44.3

- Certificate errors are now clearly explained when a website is blocked. Date errors
  suggest checking the device clock or asking the site owner to renew the certificate.
  The site information badge now shows the connection as blocked instead of secure.

## Fixes in 0.44.2

- Clear the nsec input after successfully importing a local identity. Failed imports
  keep the field value so it can be corrected and retried.

## Updates in 0.44.1

- The Password Manager can reveal a saved password from its login list for 15 seconds,
  or temporarily show it with the eye button in the add/edit password field. Revealed
  passwords are hidden when the vault locks, the Password Manager closes, or the app
  moves to the background.

## New in 0.44.0

- Browser-owned notifications report completed or failed downloads.
- Optional background work keeps the browser running after it moves to the background,
  shown by an ongoing notification. It is off by default; NCC asks once on first start,
  and Android notification permission is requested when needed. Returning to the app
  stops the foreground service. This does not enable website notifications.
- Added a background work control to Android settings.
- Hardened home-screen shortcut icon decoding against malformed and oversized favicons.

## New in 0.43.0

- Add a normal tab to the browser home screen, and request a launcher shortcut. The
  shortcut uses the page icon when available and opens the site in NCC Browser.

## Fixes in 0.42.5

- Nsite links open immediately instead of waiting for a hidden relay manifest lookup,
  so the browser shows page loading while the site resolves.
- Blossom downloads try up to three servers concurrently and stop after 20 seconds,
  avoiding long waits when a manifest lists slow or unavailable servers.

## Fixes in 0.42.4

- Fixed the nccsearch update check and downloads failing on Android because their HTTPS
  client used reqwest's uninitialized platform verifier instead of the app's explicit
  TLS root configuration.

## Fixes in 0.42.3

- **Fixed: every https:// page and nsite got stuck loading forever**, with a blank tab
  and a progress bar that never finished. Certificate verification needs an Android-side
  init call that nothing in the app ever made, so every HTTPS fetch silently failed in
  the background instead of loading or showing an error. Affected every page since
  0.42.1 (likely earlier too) — this release fixes it.

## Fixes in 0.42.2

- A dialog-styled popup (the pattern most "Continue with Google" and similar sign-in
  buttons use) no longer loses its connection back to the page that opened it. WebView
  used to read the popup's destination and reopen it as a separate, unrelated tab,
  which broke the sign-in handoff back to the original page.

## Fixes in 0.42.1

- The Password Manager is now tied to the default identity. On unlock, older local
  identity vaults are merged into it; unavailable relays are retried on a later unlock.

## New in 0.42.0

- Version 0.42.0 (versionCode 42000). The password vault now supports synced favorites,
  filtering to favorites, and sorting by title or password update time. Favorite changes
  sync without changing the saved password's age.

## New in 0.41.0

- Version 0.41.0 (versionCode 41000). Maintenance release with no Android-specific
  behaviour changes; the desktop and Android builds stay on the same version.

## New in 0.40.1

- Version 0.40.1 (versionCode 40001). Maintenance release with no Android-specific
  behaviour changes; the desktop and Android builds stay on the same version.

## New in 0.40.0

- Version 0.40.0 (versionCode 40000). Maintenance release with no Android-specific
  behaviour changes; the desktop and Android builds stay on the same version.

## Fixes in 0.36.5

- The Linux npack and deb/rpm/flatpak launchers now declare the HTTP and HTTPS
  handlers, so Nostr Navigator appears in the default-browser lists on GNOME and
  COSMIC instead of only handling `ncc://` links.

## Fixes in 0.36.4

- Added a batch MCP tool for running up to 20 ordered browser operations in one call.

## Fixes in 0.36.1

- Fixed Android WebAuthn requests bypassing the NCC passkey manager because the WebView
  rejected its HTTPS origin rule.

## New in 0.36.0

- Added passkey creation and sign-in through the NCC encrypted password vault, with
  confirmation for each use and native authenticator fallback when no NCC credential
  matches.

## Fixes in 0.35.7

- Media previews in nccsearch stop playing when they are closed, and when you leave
  the page, instead of continuing in the background.
- Updated embedded nccsearch to ncc-server v0.2.18.

## Fixes in 0.35.6

- Fixed the Linux npack launcher icon on GNOME.

## Fixes in 0.35.5

- Site permission choices can be remembered during normal browsing. Private and Tor
  decisions remain limited to their session.

## Fixes in 0.35.4

- Desktop's embedded nccsearch page can use NIP-07 through the existing signer approval flow.
- Updated embedded nccsearch to ncc-server v0.2.15.

## Fixes in 0.35.3

- Fixed the Identity screen failing to open from Settings.
- Restored NIP-07 sign-in for Android's embedded nccsearch page, using the existing
  signer approval flow.
- Home-page icons now refresh when you revisit a site, so changed favicons replace
  stale saved icons.

## New in 0.35.2

- Updated embedded nccsearch with mobile-friendly search settings, local relay preferences,
  and discovery for events, live streams and short videos.

## Fixes in 0.35.1

- Lightning payments can be scanned from QR codes, and receive invoices display a QR code.
- Replaced native Lightning dialogs with styled in-app payment and invoice flows.

## New in 0.35.0

- Added payment-card autofill and save prompts for detected secure checkout forms.
- Added device-credential and optional Nostr signer confirmation before card autofill.
- Improved payment-card deletion, identity switching, and checkout-origin checks.

## Fixes in 0.34.2

- Pressing Back from local nccsearch now returns to the home page.

## Fixes in 0.34.1

- Added an nccsearch icon to the home bottom bar when local nccsearch is enabled.
- Removed the separate “Open nccsearch” button from Search settings.

## New in 0.34.0

- Added optional local nccsearch to Search settings. It indexes configured relays on
  the device, and search activity is not published.
- Fixed the embedded search page in Android by allowing its local frame and bundling
  its static assets into the app proxy.

## Fixes in 0.33.24

- Tapping a shortcut on the home page opens it again.

## New in 0.33.23

- Added a Lightning wallet tab with Nostr Wallet Connect, balance refresh, invoice
  creation, and in-app payments. Pages can request Lightning payments through WebLN;
  each payment requires user approval.
- Bitcoin, Monero, and Lightning wallet tabs now use currency icons.

## Fixes in 0.33.20

- The Monero wallet now shows Send, the QR code and address above the sync settings, matching
  the Bitcoin wallet.

## Fixes in 0.33.19

- Fixed Android startup and ensured the Downloads screen is included in production builds.

## Fixes in 0.33.18

- Monero scanning now shows real progress (block, total and percentage) instead of a constant 0%.
- Monero shows the cached balance and history immediately while the scan catches up, and
  Refresh no longer reopens the wallet if it is already open or syncing.
- Bitcoin and Monero send forms have a QR icon in the destination field that opens the camera
  and fills in the address (and amount, when the code includes one).
- Monero shows its address and QR code before the first scan finishes.
- Links opened from other apps (when NCC Browser is the default browser) now open in a new
  tab instead of just launching the app.
- `ncc://` and `nsite://` links from other apps open in NCC Browser.
- Restoring a Monero wallet explains that the restore height controls how long the first scan takes.

## Fixes in 0.33.17

- Keep the Bitcoin and Monero receive QR code and address inside the wallet screen when the
  address is long.

## Fixes in 0.33.16

- NCC Browser can now be selected as Android's default browser and handle HTTP/HTTPS links.

**Alpha.** An early build published so the browser can be tested on a real device. It
is not a daily driver.

## Fixes in 0.33.15

- Keep the Bitcoin balance card and its contents within the wallet viewport when the
  receive QR code loads.

## New in 0.33.14

- Manage multiple Nostr identities from Settings → Identity. Add local keys or NIP-46
  connections, switch the active signer for new NIP-07 requests, and choose a default
  identity that stays first in the list. The active choice is remembered across app
  launches.

## Fixes in 0.33.13

- Keep the Bitcoin wallet screen within the Android viewport after its receive QR loads.

## Fixes in 0.33.12

- Bitcoin receive QR codes stay within the Android wallet view.
- Monero resumes from an encrypted local wallet cache after sync, reducing repeat scan
  work. Concurrent sync requests are serialized to avoid overlapping wallet scans.

## New in 0.33.11

- Long-press a home shortcut to enter edit mode. Remove several shortcuts with the X
  controls, tap another shortcut to move it to the front, or tap outside the tiles to
  leave edit mode.

## Fixes in 0.33.9

- Profile pictures now load for the images people actually use. The app previously gave
  up on anything over 256 KB (most avatars), sent no User-Agent (some image hosts then
  refuse the request) and rejected images labelled with the wrong content type. It now
  accepts up to 4 MB, identifies itself, checks the image bytes, and keeps a small
  192-pixel copy so the local cache stays tiny.

## Fixes in 0.33.7

- Fixed the profile picture never appearing on Home when signed in. The app's image
  download used a TLS setup that does not work on Android, so it failed quietly and the
  letter avatar stayed. It now uses the same certificate roots as the rest of the app.
- Fixed the app logo on the Home page showing as a broken image before sign-in.
- Wallet service requests (Bitcoin balance, history and fees) use the same fix.

## Fixes in 0.33.6

- Fixed the Home profile avatar being blocked by the Android WebView's content policy.
  The image is now fetched by the app, size and type checked, and cached locally so it
  appears on later launches without contacting the image host again.

## New in 0.33.5

- Home is available from the … menu without closing open tabs. The Home page keeps
  Shortcuts and adds separate NCC Services and Nsites sections, with bookmarks before
  recent visits in each section.
- Share to Nostr now supports `nsite://` links as well as `ncc://` and web addresses.

## New in 0.33.4

- Tor tabs now open ordinary `https://` sites (and bare host names) through Tor, not
  just `.onion` addresses. Pages are fetched by the app over Tor, so your address is
  not revealed; scripts that build their own URLs at runtime may not work.
- Tor starts when the app opens, so the first Tor tab loads straight away. This is a
  setting (Settings → Tor → Start Tor when the app opens), on by default; turn it off
  to keep Tor idle until a Tor tab is opened.

## Fixes in 0.33.3

- Wallet screens now focus on the selected currency's balance, send action, receive
  QR and address; transaction history and network settings are tucked away.
- Locked Monero wallets show one concise identity-access message.

## Fixes in 0.33.2

- Wallets now explain that access follows the unlocked local Nostr identity; there is
  no separate wallet password. Locked Bitcoin and Monero states include a direct link
  to set up or unlock the identity.
- Bitcoin service errors remain distinct from identity lock errors, so an unavailable
  Esplora service does not incorrectly prompt for identity setup.

## New in 0.33.0

- Bitcoin wallet derived from the local Nostr identity, with balance, transaction
  history, receive address and QR, fee preview, and an explicit send confirmation.
- Monero wallet created or restored from its own 25-word seed. The seed backup must be
  confirmed before the wallet record is saved. Wallet data can stay on-device or sync
  as an encrypted Nostr record; scanning uses the configured remote daemon.
- Wallet creation and restoration require an unlocked local identity. Remote signers
  cannot create spend-capable wallets.
- The New Tor tab action now sits beside the normal and private tab actions in the menu.

## Fixed in this build

- Named services no longer resolve to the default `addr` record just because that
  record was refreshed more recently. `/search` and the other services open their own
  endpoint instead of the welcome page, matching the desktop build.
- Moving between services in the same tab no longer leaves a blank page until a
  reload. Ad blocking had been treating the page being left as the initiator of a
  top-level navigation and blocking it as third-party.
- Pages that keep their script policy in a `<meta>` CSP (npanel) load their own
  scripts again. The injected NIP-07 shim no longer narrows that policy to its own
  nonce, and a header without a script directive is left alone.
- Settings → Relays accepts an `ncc://` address (`ncc://<npub>` or
  `ncc://<npub>/<service>`) and resolves it to the relay's published `ws`/`wss`
  endpoint before saving.

## New in this build

- Fixed `ncc://` and `nsite://` links that could change the address bar without loading
  the destination. Links now resolve through the current page's proxy port, and links
  explicitly opened in a new window create a browser tab.
- Fixed fullscreen on embedded video players: pressing fullscreen no longer leaves a
  black screen. The video fills the screen and Back leaves fullscreen.
- Fixed ad and tracker filter lists never downloading on Android: Settings → Security
  stayed at 0 lists. They now update, and the list count is 6 (an empty Brave list was
  dropped).
- Share to Nostr. The menu has a new Share to Nostr item, separate from the normal
  Share. It posts a public note with the page address and an optional comment of your
  own, signed with your key. It goes to your configured relays and your own relay list
  (NIP-65), never to a vault relay. It only works in normal tabs while you are signed in,
  and nothing is posted until you tap Post. Tracking parameters such as `utm_*` and
  `fbclid` are removed from web links; `ncc://` addresses are posted as they are.
- A new Appearance setting, Back button, can hide the back arrow in the address bar to
  give the address more room. Auto hides it when the phone uses gesture navigation,
  Show always keeps it, Hide always removes it. Forward stays in the menu, and
  Back is the system gesture.

- Ad and tracker protection now uses maintained Brave, EasyList and uBlock filters.
  Standard blocks the common ad lists; Strict adds privacy lists. Cached lists work
  offline, Android can update them from Settings → Security, and cosmetic rules run
  before page scripts on supported WebView versions. Video and other media requests
  are classified using WebView request metadata where available.

- Sign-in with a Nostr extension now works on ordinary websites such as nostr.com.
  Before, only NCC and nsite pages could see `window.nostr`, so a site on the regular
  web reported that no NIP-07 extension was found. Each site is asked before it can read
  your public key or sign. Private and Tor tabs sign with a throwaway key kept in memory,
  never your own.
- Tracker and ad protection is now available in Settings → Security: Off, Standard or
  Strict. Strict adds privacy lists and blocks third-party cookies. Site information
  shows the protection level and blocked-request count, and lets you allow or restore
  protection for that site. Optional external-script blocking is also available.
- Sites now ask before using location, camera or microphone. Android still shows its
  system permission prompt when the app needs access.
- Passwords and sync now also use your own relay list (NIP-65), as the desktop build
  does, so a login or bookmark saved on one device is looked for on the relays the
  other device published to. It is on by default; Settings → Passwords has a switch,
  and a vault relay still overrides everything.
- Password sync now tells you when it could not reach a relay. Before, unlocking with
  no relay reachable looked like a successful sync.
- A login saved while you were offline is now sent as soon as a relay is reachable
  again. Before, it stayed on the phone until you saved something else.
- Sync between your phone and the desktop build. Settings → Sync can keep bookmarks,
  open tabs and history in step, each with its own switch, all off until you turn them
  on. Everything is encrypted to your own Nostr key before it leaves the phone, and
  private and Tor tabs are never included. Tabs open on your other devices appear under
  your normal tabs in the tab switcher. It needs an identity stored on this phone.
- Fixes onion addresses opening to a blank screen. Tor tabs now allow requests to the
  listener port in their own starting URL, even before the shell's port handoff is
  available.
- Fixes NCC pages failing with "Could not automatically determine the process-level
  CryptoProvider", most often after coming back from the background or restarting. The
  secure connection to relays had no TLS provider chosen once Tor support was added to
  the app, so a lookup that opened a relay connection failed. It is now chosen when the
  app starts.
- Private and Tor tabs now have a browsing session of their own. Their cookies, site
  data and cache are kept apart from normal tabs, so a private tab no longer shares or
  leaves cookies on a site you also use normally. They are discarded when the last tab
  of that kind closes, and anything left by an earlier run is deleted at startup. This
  needs a recent Android System WebView; on an older one the tabs still work but share
  cookies with normal tabs, and the notices say so.
- Tor tabs no longer sit blank while Tor starts. A page opened before Tor is ready now
  shows "Connecting to Tor" with its progress and loads by itself, or says why Tor
  could not start. Choosing "New Tor tab" also starts Tor straight away, so it is
  further along by the time you have typed an address.

## Also new since 0.28

Tabs

- Tabs survive a restart. Normal tabs are reopened in their old order, and only the
  one you were on loads; the rest wait until you pick them. Private and Tor tabs are
  never saved.
- Sites keep their web storage across restarts. The local proxy now reuses its last
  port when it is free, so a site's origin no longer changes every launch and logins
  held in the page's own storage are not lost.
- Normal, private and Tor tabs are clearly separate. The tab switcher has a
  Normal / Private / Tor switch with a count for each, and "Close all" and "New tab"
  act on the kind on screen. Private and Tor tabs have their own colours (indigo and
  purple) on the toolbar, address pill, address screen and switcher, a badge on the
  pill, and no page previews. They leave no history or saved icons.

Tor

- Fixes the app closing when Tor starts. Opening the Tor settings page or entering an
  onion address in a Tor tab crashed the app, and separately the built-in Tor client
  could not start at all.
- Searching from a Tor tab works: the address bar searches through DuckDuckGo's onion
  service (or your own onion search instance), and an engine with no onion service
  falls back to DuckDuckGo instead of refusing. Typing in a Tor or private tab's
  address bar stays in that kind of tab.
- Onion sites that only serve HTTPS, DuckDuckGo's among them, now load. They used to
  redirect forever because the Tor listener only ever spoke plain HTTP to onions.

Site information

- Clear a site's data from its information sheet: cookies and local storage, with an
  optional "forget trust decisions" switch that also revokes signer access and any
  cleartext exception.
- Signer access can be trusted or revoked from the same sheet, and Revoke acts on
  exactly the service you are looking at; before, it could revoke another service of
  the same identity.
- Clearnet pages get a proper sheet instead of an error. The sheet shows the kind of
  tab and, for onion pages, that the address authenticates the site.

Passwords and settings

- Passwords. The vault is the same NIP-78 event the desktop build uses, encrypted to
  your own key, so importing the same npub brings your logins with you. Unlock asks for
  your device lock, the decrypted vault is forgotten after a configurable idle time, and
  nothing plaintext is written to disk. Settings → Passwords manages logins (add, edit,
  delete, generator, 2FA codes, auto-lock, relay); the menu fills one into the current
  page, and submitting a login offers to save it. Filling works on https and ncc pages
  only, never in private or Tor tabs, and a page can never read a password back.
- Appearance settings include text size, four accent colours, compact spacing and
  reduced motion, alongside theme and toolbar position. Settings apply immediately and
  persist across launches.

Browser chrome

- A redesigned one-row toolbar (bottom or top) with an address pill, a shield badge
  that shows how the service was verified, tab count and menu; an address screen with
  suggestions from history and bookmarks; and a new-tab page with shortcuts and your
  identity state.
- Service icons: a site's own favicon is used on shortcuts, suggestions and tab cards.
- Tab switcher with thumbnails and close-all; swipe the address pill to change tab.
- Bottom-sheet menu: forward, reload, bookmark, share, find in page, desktop site,
  copy address.
- Load progress, stop, system back that closes the sheet in front first, light and dark
  themes.

## What works

- NCC-05 resolution from relays, with SPKI (`k`) pinning of endpoints
- pages served through a loopback proxy so each service keeps its own origin
  (`<npub>.<service>.localhost`), and `nsite://` sites
- an encrypted local identity and a NIP-07 signer with per-service approval prompts
- history, bookmarks, settings (relays, search engine, HTTPS policy and appearance), downloads
- NIP-46 remote signer sessions

## What is missing

- extensions, which the desktop build has and Android will not get in the same form
- pull to refresh
- a per-site cache clear: "Clear cache" in Settings → Storage clears every site's

The desktop build is unaffected and remains the supported one.

If something breaks, the most useful report says which step failed: the proxy port in
About, whether `*.localhost` resolved, or the error the content view shows.
