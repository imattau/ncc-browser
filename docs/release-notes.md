# Release notes

## 0.48.23

- Android: Route attachments opened in new windows to the same download and save flow as links in the current tab.
- Android: Save without asking for notification permission; the Android file picker does not require it.

## 0.48.22 — Android page-generated downloads

### Fixed

- **Android:** save a page-generated file from its original WebView instead of rejecting its blob address.

## 0.48.21 — Android download reliability

### Fixed

- **Android:** preserve same-origin session information when downloading files.
- **Android:** queue save prompts so overlapping downloads cannot overwrite each other.
- **Android:** reject incomplete transfers and report HTTP and connection failures more clearly.

## 0.48.20 — Save websites as apps

### Added

- **Desktop and Android:** save a website, Nostr site or NCC site as an app from
  the browser menu. On desktop, open it from Navigator's saved-app list or its
  desktop shortcut in a dedicated window without browser controls. On Android,
  its home-screen shortcut opens the site full-screen.
- **Desktop:** app shortcuts work across Windows, macOS and Linux, including
  launches when Navigator is not already running. Removing a saved app also
  removes its desktop shortcut.

### Notes

- Saved apps open the original site in Navigator's web view. They do not add
  offline support or a service worker, so this is an app-like shortcut rather
  than full PWA installation.

## 0.48.19 — Android top toolbar scroll flicker

### Fixed

- **Android:** when the toolbar is positioned at the top, reaching the page's
  scroll boundary no longer bypasses the reveal threshold and causes flicker.

## 0.48.18 — Desktop NCC and Nsite URL handlers

### Added

- **Desktop:** `ncc://` and `nsite://` links now register with the operating
  system and open in Nostr Navigator, alongside HTTP(S) links.

## 0.48.17 — White Noise background session restore

### Fixed

- **Desktop companion:** an existing Marmot session now resumes when the browser
  starts, keeping unread chat counts current before the sidebar is opened. Startup
  verifies the signed-in browser key and pauses for an explicit connection if it
  differs from the saved account.

## 0.48.16 — Android toolbar scroll hysteresis

### Fixed

- **Android:** toolbar hides promptly when scrolling down and requires a longer
  sustained upward scroll before reappearing, reducing flicker on slow scrolls
  and brief direction reversals.

## 0.48.15 — White Noise received-message badge

### Fixed

- **Desktop companion:** messages sent by the connected account no longer mark
  chats unread or increase the toolbar badge while the conversation is away.

## 0.48.14 — White Noise conversation timeline ordering

### Fixed

- **Desktop companion:** conversation messages render chronologically, with
  the newest message at the bottom of the timeline.

## 0.48.13 — White Noise chat ordering

### Fixed

- **Desktop companion:** chats are ordered from oldest activity at the top to
  newest activity at the bottom, with pinned chats remaining first.

## 0.48.12 — extension updates and White Noise unread badge

### Fixed

- **Desktop:** replacing an extension now stops its old pages, swaps the package
  with rollback protection, reloads affected tabs, and restores the sidebar's
  prior open or hidden state without restarting the browser.
- **Desktop companion:** the White Noise toolbar icon shows the number of unread
  chats, including while its sidebar is hidden. Hiding the sidebar keeps its
  message watcher running; removing or disabling the extension stops it.

## 0.48.11 — White Noise chat startup, timeline, and profile images

### Fixed

- **Desktop companion:** direct chat rows now resolve the Rust-projected peer and display their profile avatar when available. Profile image loading follows HTTPS redirects while retaining image type and size limits, and name-only results retry periodically after an image-fetch failure.
- **Desktop companion:** timeline messages are ordered oldest to newest so the latest messages appear at the bottom.
- **Desktop companion:** the initial chat list loads before invitation and linked-device details, and repeated overview reads share a short cache.
- **Desktop companion:** invitation delivery status refreshes on relevant runtime updates and clears recipients who have already joined.

## 0.48.10 — White Noise account setup recovery

### Fixed

- **Desktop:** if secure account setup cannot confirm whether another device
  already uses the account, setup now offers a clear choice to continue on this
  device. The choice is never accepted automatically, and setup can be retried
  later if the user pauses.

## 0.48.8 — White Noise desktop companion onboarding and UI

### Improved

- **Desktop:** the White Noise companion now uses NCC's MarmotApp Rust runtime
  for account onboarding, device linking, chats, invitations, and group
  messaging. The onboarding details stay behind a single progress state; missing
  optional profile or follow metadata does not block connecting.
- **Desktop:** the companion sidebar follows the mobile app's chat, settings,
  conversation, invitation, poll, and group-management layouts.

### Verified

- Profile-free onboarding, two-account invitation acceptance and message
  exchange, and same-account Android/NCC device linking with selected history
  sync were verified in isolated Dev builds.

### Follow-up checks

- Relay outage recovery and per-relay publication convergence, remaining media
  preview/boundary cases, live multi-page poll voter presentation, and broader
  populated-chat visual review remain under verification. The companion remains
  experimental while those checks continue.

## 0.48.7 — Invite delivery and pubkey display fixes (companion 0.1.11)

### Fixed

- White Noise companion: invites to another person could silently fail to
  reach their phone if their inbox relay list wasn't on this app's own
  relays; the companion now checks a wider set of relays to find it.
- White Noise companion: several places (message authors, the account
  header, replies, poll voters, the member/admin picker) showed a raw hex
  pubkey instead of npub when no profile name was cached.

## 0.48.6 — Blossom host fix, tiling resize fix (companion 0.1.10)

### Fixed

- White Noise companion: sharing an image or other media could fail with
  "no permission for \<host\>" when a group's Blossom server wasn't on a fixed
  list. The companion can now reach any HTTPS Blossom server.
- **Linux:** the page could get clipped on the right edge after a tiling
  window manager (e.g. Hyprland) snapped the window to half the screen.

## 0.48.5 — Toolbar scroll fix, chat recovery, invitation cleanup (companion 0.1.9)

### Fixed

- **Android:** the toolbar no longer flickers when you reverse scroll direction
  mid-gesture during a slow scroll; its show/hide animation now continues from
  its current position instead of snapping to an extreme first.
- White Noise companion: dismissed or unjoinable group invitations no longer keep
  coming back when a relay re-wraps the same old invite. Invitations that can no
  longer be accepted are cleared automatically, and a new **Dismiss all** clears a
  backlog at once.

### Added

- White Noise companion: one-click **Back up chats** and **Restore chats**, using an
  encrypted, account-bound snapshot stored via Blossom and the password vault. This
  is cold recovery for reinstalling on a new machine, not live multi-device sync.

## 0.48.4 — White Noise companion fixes (companion 0.1.7)

These changes affect the experimental desktop companion. If it is already installed,
update it from **Settings → Extensions**.

### Fixed

- Long chats open at the newest message with the message box visible, and images and
  video load only near the screen.
- A message or draft stays with the chat it was written in, even if you switch chats
  while it is sending.
- A message no relay confirmed is marked “Not confirmed” instead of looking sent.
- A relay that does not answer no longer holds up connecting or sending. Chat messages
  and invitations continue once one relay accepts them.

### Improved

- New messages update only what changed, without moving you away from older messages.

## 0.48.2 — Windows packaging fix

### Fixed

- **Windows:** the bundled White Noise companion now passes extension path validation
  when the app builds its installable package.

## 0.48.1 — White Noise companion updates

### Added

- **Desktop:** the experimental White Noise companion is bundled with the app and can
  be installed from **Settings → Extensions**. The installable `.nccx` package is also
  attached to this release.
- **Companion:** improved profile handling, chat recovery, group discovery, encrypted
  media previews and uploads, replies, reactions, and relay resilience.

### Notes

- Text, invitation, reaction and encrypted-media interoperability was verified with a
  locally built White Noise Android client. Interoperability with the published Android
  release has not yet been confirmed.
- The companion is experimental. Multiple devices using the same Nostr identity are
  still limited by the current Marmot/MLS library behavior; old groups may not be
  discoverable if their key packages or epoch history differ.

## 0.48.0 — White Noise companion (experimental)

### Added

- **Desktop:** an experimental White Noise Companion extension for encrypted group
  chats. The installable `.nccx` package is attached to this release; install it from
  **Settings → Extensions → Install package**. It is not installed automatically.
- **Companion:** group invitations, chat and group management, replies, polls, contact
  sharing, encrypted file and image sharing, and optional generic desktop alerts.
- **Companion:** per-profile chat state and restart recovery. Tested message and invite
  interoperability with White Noise Android, including encrypted media and relay
  fallback.

### Changed

- **Extensions:** `blossom:group-image` is recognized by the SDK validator for the
  companion's restricted encrypted group-photo transport.
- **Companion:** White Noise EU and US relays are used as group-connection fallbacks;
  the default relay list is Damus, Primal and Ditto.

### Notes

- The companion is experimental and installed separately. Camera capture, device
  contacts, location, stickers, dictation and translation remain Android-only features.
- Archive, pin, mute, read state, ordering and folders are local to the NCC profile.

## 0.47.29 — MCP identity check

### Added

- **Desktop:** the browser control MCP now has a read-only `whoami` tool. It reports
  the Nostr identity tied to the authenticated agent connection, so an agent can check
  its own npub before signing.

## 0.47.28 — sidebar tabs and bookmarks toolbar

### Added

- **Desktop:** an optional left sidebar with your tabs above your bookmarks. It can
  shrink to a strip of icons, and the window buttons move to the address bar row.
- **Desktop:** an optional bookmarks toolbar when tabs are along the top. Bookmarks
  that do not fit are listed in a menu.
- **Desktop:** switch layouts in **Settings → Appearance** or from the browser menu.
  **Ctrl+Shift+B** shows or hides bookmarks.
- **Desktop:** right-click a bookmark to open it in a new, private or Tor tab, copy its
  address or remove it. A middle-click opens a new tab of the same kind as the current
  one.

### Fixed

- **Desktop:** adding or removing a bookmark now updates every open window.

Tabs stay along the top, with the bookmarks toolbar hidden, until you change them.
**Reset appearance** also restores this layout. Android is unchanged.

## 0.47.27 — identity sync and Tor address fixes

### Fixed

- **Desktop and Android:** identity sync no longer stops for good when one relay does
  not answer. A copy of the list from any relay is enough, and every copy returned is
  merged. If none returns a copy, at least half the relays must answer, and the error
  names those that did not.
- **Desktop and Android:** moving the identity list to a new default identity no longer
  needs every relay when the old list has been found.
- **Desktop:** the same relay written two ways is counted once, and a slow relay no
  longer hides the answers of the others.
- **Desktop:** sync can no longer be left unfinished when the same update is sent to one
  relay twice at once.
- **Desktop:** publishing a service with a Tor address no longer reports "Tor did not
  return the onion service id and key" when the saved address is used again.

If the only relay holding your latest change is unavailable, a device can sync from an
older copy, so a removed identity can briefly be added back. When the removal arrives,
the app asks before deleting anything.

## 0.47.26 — identity removal sync and wallet connect fix

### Changed

- **Desktop and Android:** removing a saved identity now asks what you mean. **This
  device only** stops sync adding the key back here. **Also stop syncing it
  everywhere** takes it out of your synced list, and other devices ask before deleting
  their own copy.
- **Desktop and Android:** the identity that protects your synced list cannot be
  removed while identity sync is on. Turn sync off, or migrate the list to another
  default first.
- **Update every device.** Older versions can put a removed identity back into the
  synced list until an updated device syncs again. Removals made before this version
  were not recorded; if such a key returns, remove it again. Removing a key does not
  revoke it or erase old encrypted copies.

### Fixed

- **Desktop and Android:** a removed identity no longer returns at the next sync.
- **Desktop and Android:** open identity lists reload when sync adds a key (on Android,
  the Identity screen).
- **Desktop:** an unchanged identity list is no longer published again on every sync.
- **Desktop and Android:** if the key that protected your synced list is already gone,
  you can continue with the current default's list.
- **Desktop and Android:** a valid Nostr Wallet Connect address is accepted when the
  pasted text has quotes, a label, spaces or invisible characters around or inside it.

Version 0.47.24 was never published. Its guided publishing changes first shipped in
0.47.25.

## 0.47.25 — encrypted identity sync

### Added

- **Desktop and Android:** optionally sync local identities in a separately encrypted
  Nostr vault alongside passwords, history and bookmarks. Identity sync is off by
  default. Changing its signing identity requires an explicit migration because the
  vault must be re-signed; the old encrypted copy remains available for older devices.

## 0.47.24 — guided publishing on desktop

### Changed

- **Desktop:** publishing a site is now four steps: folder, name, check and publish. The
  check step shows what will become public, which identity signs and whether a live site
  will be replaced.
- **Desktop:** adding a service is now three steps: your app, access, then check and
  publish. One button saves, optionally creates a Tor address and publishes. Each saved
  service shows what it needs next.
- **Desktop:** publishing shows each stage, and a failed stage can be retried. A failed
  Tor stage can be skipped. Progress stays available if you open another page.
- **Desktop:** less common settings are under **More options**. Some buttons are
  renamed: Republish is now **Update**, Verify is **Check files**, Onion is **Tor
  address**, HTTPS is **Add HTTPS** and Find endpoints is **Find addresses**.

### Added

- **Desktop:** an unfinished service, unsaved service edits and a site's details are
  kept on this computer after a restart or crash. For a site, choose its folder again.
  A service form started from a private or Tor tab is not written to disk.

### Fixed

- **Desktop:** a new service no longer asks you to connect an identity when you already
  have one.
- **Desktop:** the suggested short name for a site keeps whole words.
- **Desktop:** leaving the Sites page during a publish no longer hides its progress and
  Cancel button.

## 0.47.23 — faster Monero wallet catch-up

### Changed

- **Desktop and Android:** a long Monero scan now saves its progress about every 90
  seconds, so closing the app no longer loses the whole scan. Opening the wallet again
  while it is still scanning rejoins that scan. The balance and transactions update at
  each save.
- **Desktop and Android:** restoring a wallet asks roughly when it was created, and
  starts scanning a month before that date. A block height can still be entered
  instead. The scan no longer defaults to the whole chain; enter height 0 for that.

### Fixed

- **Desktop and Android:** wallets created in the browser started scanning about two
  years before they needed to. New ones now start about a week back. Wallets created
  earlier keep their saved starting point.
- **Desktop:** the wallet now keeps what it has scanned, encrypted on this device,
  instead of starting again each time it is opened.
- **Android:** the first scan after the backup check now shows its progress.

## 0.47.22 — links open their apps on Android

### Added

- **Android:** tapping an `https://` link to another site now opens the app that is its
  default handler, such as Zapstore for its listings. Private and Tor tabs keep every
  link in the browser, as do redirects and navigations without a tap. Needs Android 11.
  To see the web page instead, open the link in a new tab from the long-press menu.
- **Android:** the toolbar moves out of the way as you scroll down a page and returns
  as you scroll up.

### Fixed

- **Android:** following a link into another app, including email and phone links, no
  longer changes the address bar of the page you left.

## 0.47.21 — pages follow signer changes

### Changed

- **Desktop and Android:** open normal pages now receive NIP-07 `accountsChanged`
  events when the active identity is switched or removed. Pages can subscribe with
  `window.nostr.on('accountsChanged', listener)` and unsubscribe with `off`.
- **Android:** account changes also reach NCC pages served through the local proxy.

## 0.47.20 — Tor tabs no longer name the browser

### Privacy

- **Tor tabs, desktop and Android:** requests no longer carry this browser's name. They
  send a plain Chrome user agent and `Accept-Language: en-US,en;q=0.9`, without client
  hints or, on Android, the app's package name. Page scripts see the same user agent,
  and the app-named page objects are gone.
- **Desktop:** Tor tabs no longer offer passkeys saved in the browser, as on Android.
- This does not make a Tor tab look like Tor Browser, and a page's own scripts can
  still tell which browser it is. Workers and blank frames still report the device
  language. See "Tor tabs" in the README for the other remaining signs.

### Changed

- Outside Tor tabs, sites can still recognise the browser by `NostrNavigator/` in the
  user agent. **Desktop:** scripts in service workers now see the plain user agent in
  every tab.

## 0.47.19 — Android long-press menu

### Added

- **Android:** long-press a link for **Open in new tab** (it loads in the background,
  with **Switch**), open in a private tab, copy, share, **Share to Nostr** and download.
  Pictures can be opened, downloaded or have their address copied; email addresses and
  phone numbers can be opened in another app or copied. Private tabs only open links
  privately, and Tor tabs offer no downloads outside Tor.

### Fixed

- **Android:** the app's native side never received the local proxy ports. This could
  stop `ncc://` links on ordinary websites from opening, and could record the address of
  a download from a private pop-up.
- **Android:** closing a tab that was not on screen could switch to another tab.
- The release `SHA256SUMS.txt` no longer includes an entry for itself that fails to
  verify. Desktop has no other changes.

## 0.47.18 — desktop startup fix

### Fixed

- The 0.47.17 desktop app failed to start with `Cannot find module
  '@noble/curves/secp256k1.js'`: two libraries used by the new Lightning invoice code
  were left out of the installed app. They are now built into it, and the build fails if
  the desktop app would load a library that the installer leaves out. Android has no
  changes apart from the version number.

## 0.47.17 — wallet usability and payment review

### Changed

- Bitcoin, Lightning and Monero selectors now use consistent icon-only controls with
  accessible currency names.
- Android Lightning send and receive use in-app steps instead of system prompts.
- Desktop and Android show decoded Lightning invoice details before payment and reject
  expired or invalid invoices.
- Bitcoin and Monero can scan payment QR codes on desktop; Android can scan Lightning
  invoices.
- Lightning connection URIs are masked by default, with an explicit reveal control.

## 0.47.16 — Android pull-to-refresh

### Fixed

- Android pull-to-refresh now shows an indicator on the page and needs a short hold
  before letting go, so scrolling no longer reloads pages by accident. Sliding back up
  cancels.

## 0.47.15 — named nsite addresses on Android

### Fixed

- On Android, NIP-5A named-site `nsite://` addresses now open. 0.47.14 said they did,
  but they failed to load there. So did any `nsite://` address typed with a
  64-character hex key.
- On Android, a page that fails to load is no longer reported as a certificate problem
  unless there was one.

There are no desktop changes in this release.

## 0.47.14 — more reliable password saving and filling

### Fixed

- The offer to save a login now appears on far more sites. Before, it needed a plain
  form submit. It now also covers sign-ins run by a script, Enter, password changes,
  and forms built as page components.
- Filling no longer puts a saved password into a signup form, or your username into a
  search box or a hidden field. It also works on sign-ins that ask for the username
  first.
- A save that fails can be tried again. Before, trying again said the request had
  expired. This includes saving after unlocking on desktop.
- On desktop, clicking outside the save prompt no longer discards it.
- On Android, saving from the login editor shows progress and a result, and a double
  tap cannot add the login twice.

### Changed

- Saved accounts now appear when you tap into a login field: a list under the field on
  desktop, and a sheet above the address bar on Android.
- On Android, the prompt to save a login uses the same sheet instead of covering the
  page. It shows progress, then whether the save worked.

### Added

- `nsite://` addresses can use the NIP-5A named-site form, which joins the site's key
  in base36 and the site name.

### Security

- On Android, a frame embedded in a page can no longer prompt you to save a login under
  that page's address.
- Filling now checks again that the page is still the one the login belongs to.

Logins inside embedded frames are not detected or filled.

## 0.47.13 — password deletion feedback on Android

### Fixed

- Android now asks before deleting a login, naming the login and username.
- While the delete runs, the button shows a spinner, and Save, Generate and Delete are
  disabled. A second tap does nothing.
- The result is now visible: a message with an icon says the login was deleted, that
  relay sync will retry, or why the delete failed. A failed delete keeps you on the
  login. Before, the confirmation appeared below the list, usually off screen.

There are no desktop changes in this release.

## 0.47.12 — longer password lists

### Added

- Password lists can grow past the old 40,000-byte limit. The browser adds up to 16
  encrypted parts as needed, and you still see one list. There is nothing to set up or
  migrate.
- A login that outgrows its part is moved safely: the old copy stays until every relay
  has accepted the new one.
- If part of the list has not synced, the browser says so, and creates no new part until
  it has.

### Before the list grows

- **Update every device to 0.47.12.** Versions before 0.47.11 show only the first part.
  0.47.11 shows every part, but can put a moved login back in its old part, which may
  become too large for a relay to accept.
- Once the list has more than one part, an encrypted export holds all of them, and
  versions before 0.47.11 cannot import it.
- If "pending relay sync" never clears, check your relays. A relay that always refuses
  saves leaves moves unfinished, with both copies taking space.

## 0.47.11 — password deletion

### Fixed

- Logins can be deleted when the password vault is full. A deleted login no longer
  keeps its password, notes or other secrets, which also frees the space used by
  earlier deletions. The space saving is stored with your next change.
- A failed delete now shows its error on that login.
- On Android, password edits and deletes could be undone by an older desktop copy. If a
  deleted login came back, delete it again.

### Changed

- Android shows saved passwords without waiting for relays.
- Desktop and Android can read and update password vaults stored in several parts, to
  prepare for longer password lists. No version creates a second part yet, so the
  storage limit has not increased.
- Update every device: older versions can still undo or refuse deletions.

The nsec import fix in this release is Android only; see the Android release notes.

## 0.47.9 — managing people and duplicate services

These changes are to the desktop app.

### Fixed

- **Publish this page…** no longer starts a second service when one of yours already
  uses that port on this computer. It names the existing service instead; **Add
  service** still creates a separate one. If you already have two for one server, keep
  one, because their router instructions conflict.
- People ticked for one service no longer stay ticked when you open another.

### Changed

- **Share** is now **People**, with a count of working links. It opens after you add or
  edit a private service.
- The picker marks who already has access. The list below uses contact names, **Revoke**
  is now **Remove access**, and a removed person can be added again or deleted from the
  list.

## 0.47.8 — sharing contacts

### Fixed

- On desktop, the contacts offered when sharing a service now belong to the identity
  that signs it, not the one that was active when Services opened. Switching identity
  also clears recipients already chosen. An identity that follows nobody shows no
  contacts; paste the recipient's npub instead.

## 0.47.7 — private service privacy

### Fixed

- New readable records (NCC-02) for private services and shares no longer include the
  certificate fingerprint; it stays in the encrypted locator. Publishing replaces older
  records that have it, as far as the queried relays return them.
- A private service now keeps its anchor setting after a restart.
- New share links use random IDs. Older IDs could be matched to a recipient; the
  service card marks active ones. Revoke, renew and send the new link.
- The browser's HTTPS certificate no longer names your LAN address. An older one is
  replaced when its proxy starts, so publish again.

Service names, your identity, record times, expiry and size remain readable, and old
copies of records may still exist.

## 0.47.6 — HTTPS for hosted services

### Fixed

- On desktop, HTTPS added by the browser can now be reached from other devices. Saved
  endpoints stay as typed; publishing and sharing send the correct ports and
  certificate pins. Internet visitors need the router rule shown on the service card.
- Publishing or sharing turns HTTPS on when one of this computer's `https://`
  endpoints is really a plain HTTP server.
- Removing a service now stops its HTTPS proxy.
- Onion setup handles a plain HTTP server saved as `https://`.
- A failed HTTPS handshake is no longer reported as a certificate mismatch, and other
  HTTPS endpoints are tried.

## 0.47.5 — Android swipe feedback

### Improved

- Android now shows a pull-to-refresh indicator and animates tab cards as they are
  swiped closed.

## 0.47.4 — editing hosted services

### Fixed

- On desktop, saving changes to an existing service under Your services no longer fails
  with "A service id is required".

## 0.47.3 — Android swipe gestures

### Added

- On Android, swipe down on a page or the tab switcher to reload the active page. Swipe
  a tab card left or right in the switcher to close that tab.

## 0.47.2 — Android external links

### Fixed

- Android now reliably opens links shared by other apps on cold and warm starts.

## 0.47.1 — restore Android signer profiles

### Fixed

- Android identity settings now import the npub decoder used to label saved signers,
  preventing the profile list from failing to render after an identity import or refresh.

## 0.47.0 — local TLS proxy for hosted services

### Added

- Publishing a hosted service with a plain `http://` endpoint can now add a local TLS
  proxy: the browser generates and keeps a self-signed certificate, terminates TLS on
  a loopback port in front of the endpoint, and publishes that proxy's `https://`
  address pinned with the certificate's fingerprint. No certificate needs to be
  installed on the service's own server, and the address and pin stay stable across
  restarts. The plain `http://` endpoint is left in place.

## 0.46.0 — profile-aware signer selection

### Added

- Identity pickers on desktop and Android now show a profile image and username when
  available, with a shortened npub beneath the name. Pickers fall back to the npub and
  an initial avatar when profile metadata is missing or unavailable.
- Profile metadata is loaded from configured relays and cached for six hours, so signer
  selection remains usable while relays are offline.
- The service signing identity picker now uses the same profile-aware presentation as
  the other identity selectors.

## 0.45.2 — fix the release build

### Fixed

- Bumped the bundled Tor Expert Bundle to 16.0.3; 16.0.1's assets were removed from
  dist.torproject.org, which 404'd every platform's release build (this blocked
  v0.45.0 and v0.45.1 from publishing).

## 0.45.1 — site publishing identity picker

### Added

- The site publishing settings now have the same "Signing identity" picker as hosted
  services: pick an existing identity, create a new one, or use a one-off key, instead
  of always publishing under whatever identity happened to be active.

## 0.44.4 — White Noise hand-off

### Added

- Viewing an `ncc://` site you don't own now offers a "Message this owner via White
  Noise" action in the site info panel, on both desktop and Android. It opens
  `whitenoise://user/<npub>` through the OS; no signer or session state is shared with
  White Noise.
- The project website links to the project's own White Noise contact in its header,
  mobile menu and footer.

## 0.44.0 — notifications and background work

### Added

- Browser-owned notifications now report completed or failed downloads on desktop and
  Android.
- Android can keep browser work running after the app moves to the background, using
  an ongoing foreground-service notification. This is opt-in, off by default, and
  offered once on first launch; Android notification permission is requested when
  needed.
- Android settings now include a control for background work. Returning to NCC Browser
  stops the foreground service.

### Fixed

- Android home-screen shortcut icons are decoded with bounded dimensions and memory use,
  preventing malformed or oversized page favicons from crashing shortcut creation.

## 0.43.0 — add sites to the home screen

### Added

- Add a normal tab to the browser home screen on desktop and Android. Desktop also
  creates an OS desktop launcher; Android offers to pin a launcher shortcut and uses
  the page icon when available. Home screen entries can be removed from the browser.

## 0.42.3 — Android: fix all page/nsite loads hanging forever

### Fixed

- **Android: every https:// page and nsite got stuck loading forever.** Certificate
  verification (`rustls-platform-verifier`, used to check certificates against the OS
  trust store) requires an Android-side JNI init call before its first use, which the
  app never made — so every HTTPS fetch, whether a plain page or nsite content (itself
  fetched over HTTPS), panicked the worker handling it and the tab just sat there with a
  stuck progress bar instead of loading or showing an error. Reproduced live against the
  actual v0.42.1 build before fixing it; confirmed both a normal site and an nsite load
  correctly afterward.

## 0.42.2 — OAuth sign-in popups, and password vault backfill

### Fixed

- **"Continue with Google" (and similar OAuth popups) now work.** A popup was always
  denied and reopened as a disconnected tab, losing `window.opener` — which broke the
  `postMessage` handoff OAuth providers rely on to hand back the signed-in result. A
  popup sized like a deliberate sign-in/payment dialog, or opened to a known
  identity-provider host, now opens as a real auxiliary window with `window.opener`
  intact. Applies to Android too (WebView's `onCreateWindow`, same underlying problem).
- **Google Sign-In's FedCM path no longer errors out before the popup even opens.**
  Electron exposes the FedCM JS surface but has no working implementation behind it;
  FedCM is now disabled at the Chromium level so sites fall back to the popup flow.
- **The app no longer appears to freeze after a sign-in popup closes.** The auxiliary
  popup window has no native parent (some Wayland compositors don't support the
  `xdg_foreign` protocol that would need), which could leave the main window never
  getting input focus back. Focus is now reclaimed explicitly when the popup closes.
- **A self-closing popup (e.g. once an OAuth flow finishes) no longer crashes the app
  or leaves a dangling tab.** A tab whose `WebContentsView` destroys itself out from
  under it (the page calling `window.close()`) is now cleanly removed.
- **Every local Nostr identity now gets a recovery copy of its nsec in the password
  vault**, not just ones freshly generated in-app. A key's nsec was previously only
  ever saved to the vault at the moment it was generated — never on import, and never
  retroactively for an identity that already existed. Importing now saves it too, and
  existing identities are backfilled on the next unlock (a deliberately deleted entry
  is not recreated).

## 0.41.0 — agent sign-in, self-publishing nsite client, and profile display

### Added

- **An agent can sign in to sites as itself.** A tab opened by an agent's own `tab_new`
  call now answers `window.nostr` (NIP-07) with that agent's own identity, not the
  human's. Signing in is a second, independent approval track from site access, each
  with its own revoke/"stop" control in Agent control.
- **`agent-client/`**: a single-file, no-build nsite built for automation agents to
  drive — sign in, set a profile and avatar, follow and unfollow accounts, post, read a
  simple feed, and republish the exact same site under whoever is signed in (no
  re-upload, since nsite files are content-addressed). Verified end-to-end as a live
  connected agent.
- **Agent control shows each agent's own profile and nsite.** A best-effort, cached,
  non-blocking relay lookup surfaces an agent's name, avatar and nsite address next to
  its npub, with its own refresh control.

### Fixed

- `saveAgentSecret` after an upstream refactor split the password vault's relay-sync
  engine out of `PasswordService`.
- The nccsearch/site-publisher prebuild scripts now fall back to a plain `npm` lookup
  (through a shell) when an inherited `npm_execpath` turns out not to be runnable.

## 0.40.1 — per-agent Nostr identities for Agent control

### Added

- **Each automation agent gets its own Nostr identity.** Settings → Agent control now
  lists named agents instead of one shared token; adding an agent generates a Nostr
  keypair whose nsec is its MCP connection credential, saves that nsec in the password
  manager, and gives the agent its own independent site-approval grants. The connect
  command is shown in full once, then stays masked behind a “Reveal” button that
  requires the password manager to be unlocked.

## 0.40.0 — password health and per-tab transport

### Added

- **Password strength and vault health.** The add/edit login form now scores each
  password locally, and Settings → Passwords can scan the unlocked vault for weak,
  reused and stale entries against a configurable rotation window. Scoring never
  leaves the machine or touches a relay.

### Fixed

- **Transport is tracked per tab.** A Tor tab showing an onion document no longer
  marks a normal tab for the same service as “over Tor” — which also stopped that
  tab's subresources from being fetched through Tor.
- **Quitting keeps the open tabs.** The empty window written during shutdown no
  longer replaces the real session, so the next launch does not restore a blank
  window.

### Changed

- **Smaller, independently testable main-process modules.** The browser shell,
  bootstrap, settings, wallet, hosting discovery and password vault were split
  into focused modules, with import-boundary lint and 720 unit tests. Selectors,
  visible text and shortcuts are unchanged.

## 0.39.3 — deletion requests for nsites

### Added

- **Removing a site publishes a NIP-09 deletion request.** The signed `kind 5` event
  carries an `a` tag for the site address (`35128:<pubkey>:<siteId>`, or
  `15128:<pubkey>:` for the root site) and an `e` tag for the manifest, and is sent to
  the site relays before the local record is removed. If there is no identity, the
  active identity does not own the site, or no relay accepts it, the removal stays
  local and the UI reports why.
- **Discovery respects deletions.** It queries the owner's `kind 5` events and skips a
  manifest whose event id was deleted or whose address has a deletion at or after its
  `created_at`.
- **Restoring a deleted site** works by republishing the same site id from its source
  folder. The new manifest has a newer `created_at`, so it wins over the deletion and
  clears the hidden entry.

## 0.39.2 — address before endpoints and opt-in public reachability

### Added

- **The service address can exist before its endpoints.** `ncc://<npub>/<service>` is
  derived from the identity and service id; the Add service form shows and copies it,
  and you can save the service without endpoints. **Publish** and **Share** still need
  a reachable endpoint and say so.
- **The discovered public address is explicitly opt-in.** It has its own
  “Include … in the locator” checkbox under Internet reachability instead of sharing the
  general candidate list.
- **Local network only** hides public and current-page candidates and removes any
  selected discovered public URLs (and their pins), leaving loopback/LAN/IPv6
  candidates untouched.
- **Duplicate site records** for the same owner and site id are replaced instead of
  multiplied; an old index with duplicates now keeps the newest record.

## 0.39.1 — rediscover published sites

### Fixed

- **A previously published site no longer disappears from Sites.** The page only read
  the local `nsite-sites.json` index. Opening Sites now queries the configured and
  NIP-65 relays for the active identity's latest kind 15128/35128 manifests and rebuilds
  missing entries. A **Find published** button runs the same lookup on demand.
- **Removed sites stay removed.** Deleting a site records it in the index's hidden list,
  so relay discovery does not bring it back. Republishing the same address clears the
  hidden entry, and the page shows how many removed sites are hidden.

## 0.39.0 — service identities, TLS certificates and standalone discovery

### Added

- **Choose the identity for a service.** The Add service form lists every saved
  identity and reuses the selected one, so an existing signer no longer has to be
  recreated.
- **One New identity button with an Add to identity list checkbox.** Checked creates a
  saved local identity; unchecked creates a one-off identity for this session, shows
  its nsec, and can be promoted later. The promotion checkbox is disabled once the npub
  is already saved. Switching away from or replacing a one-off asks for confirmation.
- **TLS certificates for HTTPS endpoints.** Import a PEM/DER certificate to derive the
  NCC-05 `k` pin, or generate a self-signed certificate with SANs for every endpoint
  host. Generated `<name>-cert.pem` and `<name>-key.pem` (key `0600`) are written to a
  folder you choose. Matching endpoints switch to `https://` and carry the pin; a
  certificate that does not name an endpoint host leaves it unpinned. The browser does
  not terminate TLS; install the files in the server.
- **Find endpoints without opening a page.** Enter a port (or use the first endpoint,
  then 80/443); discovery scans this machine's IPv4/IPv6 addresses, reports whether Tor
  is running, and offers candidates as checkboxes. With a TLS pin it produces HTTPS
  candidates; otherwise HTTP.
- **`nsite://` bookmarks.** nsite addresses can be bookmarked and now sync with tabs and
  history; the bookmark action no longer silently does nothing.

### Changed

- **Sharing after adding.** Adding a private service opens Share immediately so the
  contact list is visible. The intro now describes the contact-list flow instead of
  “share with one npub”.
- **Loopback-only services** show a warning in Share and cannot create links until a
  LAN, public or `.onion` endpoint exists.
- **Bare endpoint addresses** such as `192.168.1.20:8080` or `[2001:db8::1]:8080` are
  accepted and default to HTTP; an explicit `https://` keeps TLS. Editing a service
  preserves its existing TLS pins.

## 0.38.1 — main-process TLS crash fix

### Fixed

- **The main process no longer crashes while loading.** Node's global `fetch` could
  abort with `AssertionError: assert(this.paused)` in `Parser.finish` when a TLS server
  closed a response mid-stream. The startup filter-list download used it, so the app
  could show “A JavaScript error occurred in the main process” on launch. Protection
  lists, UPnP discovery and the public address lookup now use a `node:http`/`node:https`
  helper with a hard timeout, a response size cap and explicit redirects.
- **NCC conventions link.** The site now points at
  `github.com/imattau/nostr-community-conventions` instead of a 404 path.

## 0.38.0 — reachable services, onion endpoints and address changes

### Added

- **Endpoint discovery.** Publishing a local page fills the endpoint list from the
  current URL, this machine's interfaces, a global IPv6 address, an HTTPS page and any
  onion address. Every candidate carries a confidence label (`owner only`,
  `same network`, `globally routable, firewall-dependent`, `verified`, `unverified`).
- **Router classification.** The WAN address is read locally over UPnP IGD, then
  NAT-PMP. `100.64.0.0/10` is reported as carrier-grade NAT, a private WAN as double
  NAT, and a public WAN still requires a forwarding step.
- **Automatic Tor onion endpoints.** A service with a loopback endpoint gets an
  **Onion** action. The bundled Tor creates the hidden service, the address is verified
  through the browser's own SOCKS proxy, and the key is stored at `0600` so the address
  survives restarts. Stored onions are re-attached when Tor becomes ready, at launch and
  before publishing, and removed with the service or on quit.
- **Opt-in public address confirmation.** Settings → General offers `Ask` (default),
  `Always` and `Never`. The provider (`api64.ipify.org`) is named in the form, receives
  no identity or service metadata, results are cached for ten minutes, and the check
  never runs while Tor is preferred. A match with the router WAN is confirmed; a
  mismatch is called out as CGNAT or another NAT layer.
- **Explicit router port mapping.** UPnP IGD is tried first, then NAT-PMP. The mapping
  forwards one TCP port to the first private IPv4 interface, is described as
  `Nostr Navigator`, has a two-hour lease, is persisted at `0600` and is removed on
  request or quit. A non-public WAN address is refused. The mapped URL is added as
  **unverified**.
- **Reachability checks and monitoring.** A mapped port can be checked from a Tor exit
  node, an external vantage point with no extra service. While Tor is already running,
  mappings are re-checked every ten minutes; two failures raise one Services alert with
  **Check again**, and a later success clears it.
- **Address changes.** Interfaces are checked once a minute and the router WAN every ten
  minutes. A changed IPv4 address, IPv6 prefix or WAN address shows a Services banner
  with **Update & republish** (replace endpoints, sign and publish each changed service)
  and **Update endpoints only**. Per-service publish failures are reported without
  stopping the rest.
- **Site icons.** The project site now uses the application icon for its favicon, Apple
  touch icon, header/footer mark and web manifest.

### Changed

- Bundled Tor no longer starts with `--ClientOnly 1` and now exposes a loopback control
  port with cookie authentication, which is required for onion services. An external Tor
  can be used with `NCC_TOR_CONTROL` and `NCC_TOR_COOKIE` or
  `NCC_TOR_CONTROL_PASSWORD`.

### Notes

- An onion endpoint only exists while Tor and the browser run.
- A direct IPv4 endpoint still needs a port forward; discovery and confirmation never
  claim otherwise.
- A mapped port stays unverified until the Tor-exit check succeeds.

## 0.37.1 — private anchoring, strict publishing and multi-contact sharing

### Fixed

- **Private NCC-02 anchors** no longer expose the endpoint. A private service or share
  publishes a `kind 30059` record with `d`, `exp` and an optional `k`, but no `u`;
  NCC-05 remains the only endpoint source.
- **Strict anchoring now applies to publishing.** When Require NCC-02 service records is
  on, the anchor is written first and the locator is only published if at least one relay
  accepted it. A rejected anchor fails the service/share instead of leaving a locator that
  strict recipients would reject.
- **A private share gets its own no-`u` anchor** under its `share-…` d tag. The canonical
  service anchor does not satisfy a share because anchored resolution looks up the anchor
  by the requested d tag.

### Added

- **Share with multiple contacts.** The share picker reads the active identity's kind-3
  follow list and caches kind-0 names, NIP-05 identifiers and pictures in
  `userData/contacts.json` (0600). The cache opens instantly, refreshes after six hours or
  on demand, and is per identity. Search, select several people, or paste an npub.
- **One link per recipient.** Each recipient gets their own NIP-44 locator and no-`u`
  anchor, because NIP-44 has one conversation key per recipient. Duplicate recipients are
  collapsed, one failure does not stop the rest, and each link can be revoked or renewed
  independently.

### Site

- The project site now links the Nostr git mirror (gitworkshop.dev, announced on
  `relay.ngit.dev`) alongside GitHub, with NostrHub as a secondary index.

## 0.37.0 — hosted services and static sites

### Hosted services (desktop)

- **Settings → Services** publishes a running HTTP service as
  `ncc://<npub>/<service>`: sign an NCC-05 locator, encrypt it to yourself by default,
  publish to your relays and renew it while the browser runs.
- **Private links**: share a private service with one recipient npub. The share is the
  same payload NIP-44 encrypted to that key under a reserved `share-…` tag, with an
  expiry, copy/revoke/renew actions and a **Shared with me** list.
- The resolver treats `share-…` as exact-only, so a missing or expired share never
  falls back to the owner's generic `addr` service.
- **Menu → Publish this page…** on a loopback page, and Welcome cards for your services.

### Static sites

- **Settings → Sites** publishes a built folder as a NIP-5A site. Files are hashed and
  uploaded to Blossom (BUD-02), a `15128`/`35128` manifest is signed with the active
  identity, and published through the relay pool.
- Open, copy, verify and republish `nsite://<npub>/<site>/`; unchanged files are skipped
  by hash.
- Cancel an in-progress upload or verification. A cancelled publish writes no site or
  manifest; blobs already accepted remain on Blossom.
- The standalone site publisher from ncc-server is bundled at `nccpublish://app/` as a
  fallback.
- **Menu → Publish a site** and a Welcome card.

### Notes

- Nsite and hosted-service content is public unless the locator is shared privately;
  Blossom servers may garbage-collect unpinned blobs.
- NIP-46 signers prompt on the device for site upload authorisations and for service
  publishing.
- The Android build gets the version bump but not the desktop Services/Sites UI yet.
