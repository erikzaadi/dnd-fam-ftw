# Website flow map

A map of every screen in the website, how a player gets there, and where each button leads. It ends with a ranked list of dead ends, missing next steps and confusing names. Built from `frontend/src/App.tsx` and the pages and dialogs it renders, after the campaign wizard's Advanced steps (#176) landed.

This is a snapshot: no code changed with it. Each finding becomes its own issue once it is approved.

Two things are on almost every page and are not repeated in the table:

- **Banner back arrow** (`SiteHeader`): on every page except Home, the adventure screen, car mode, terminal mode and the TV page. It goes to Home, or to sign-in when signed out.
- **Account menu** (top right of the banner, signed in only): current realm, **Switch realm** (one entry per other realm), **Invite your party** (dialog, owners who can invite), **Settings**, **Sign out** (to sign-in, or to the TV page on a TV).

## Diagram

```mermaid
flowchart TD
  subgraph Auth["Signed out"]
    Login["/login<br/>Sign in"]
    Verify["/verify-email<br/>Check your email"]
    Picker["/namespace-picker<br/>Choose Your Realm"]
    Request["/request-invite<br/>Request an Invite"]
    Accept["/accept-invite<br/>Join realm"]
    TV["/tv<br/>Sign in this TV"]
  end

  subgraph Setup["Home and setup"]
    Home["/<br/>Home"]
    FirstRun(["First-run wizard"])
    Rollin["/get-me-rollin<br/>Get Me Rollin'"]
    Wizard["/create-session<br/>New adventure chooser"]
    EditDlg(["Edit adventure dialog"])
    EditWiz["/session/:id/edit-campaign<br/>Edit the Plan"]
    Settings["/settings"]
    Tokens["/access-tokens<br/>AI assistant access"]
    Help["/how-to-play"]
    Link["/link<br/>Sign in a TV"]
    Consent["/oauth/consent<br/>Connect an assistant"]
  end

  subgraph Play["Adventure"]
    Assembly["/session/:id/assembly<br/>Assemble Your Party"]
    Recap["/session/:id/recap<br/>Catch up"]
    Session["/session/:id<br/>Adventure"]
    Ending(["Ending / Campaign Over"])
    Car["/session/:id/car<br/>Car Mode"]
    Term["/session/:id/terminal<br/>Terminal"]
  end

  Login -- Email me a code --> Verify
  Login -- Google --> Home
  Login -- Playing on a TV? --> TV
  Verify -- Enter the realm --> Home
  Verify --> Picker
  Verify --> Request
  Verify -- Use a different email --> Login
  Picker -- realm --> Home
  Accept -- Join realm / Open realm --> Home
  Accept -- Sign in --> Login
  TV -- approved on a phone --> Home

  Home --> FirstRun
  FirstRun -- Onboarding --> Rollin
  Home -- GET ME ROLLIN' --> Rollin
  Home -- New adventure / or start your own / n --> Wizard
  Home -- Roll the Bones --> Session
  Home -- Play --> Session
  Home -- Play, no heroes --> Assembly
  Home -- Fallen or Recap --> Recap
  Home -- Heroes --> Assembly
  Home -- Drive mode --> Car
  Home -- Edit / Info --> EditDlg
  EditDlg -- Edit in wizard --> EditWiz
  EditWiz -- Save changes / Cancel --> Home
  Home -- Settings / Your Realm --> Settings
  Home -- How to Play --> Help
  Rollin -- Let's Roll! --> Session
  Rollin --> Help
  Rollin --> Settings
  Settings -- Save / Cancel --> Home
  Settings -- Replay First Setup --> FirstRun
  Settings -- Assistant access tokens --> Tokens
  Consent --> Tokens
  Link -- Back to your adventures --> Home

  Wizard -- Create adventure --> Assembly
  Wizard -- Create and start --> Session
  Assembly -- BEGIN ADVENTURE --> Session
  Recap -- Enter Adventure / Skip --> Session
  Recap -- Exit --> Home
  Session -- Car Mode --> Car
  Session -- Konami code --> Term
  Session -- Exit --> Home
  Session --> Ending
  Ending -- Continue this world --> Session
  Ending -- Return Home --> Home
  Car -- Exit Car Mode --> Session
  Term -- Car mode --> Car
  Term -- Esc / exit --> Session
```

## Screens

### Signed out and sign-in

| Screen | How you get there | CTAs and where they lead |
|---|---|---|
| `/login` Sign in | Any signed-in page while signed out; Sign out; back arrow on public pages | **Email me a code** → `/verify-email`. **Continue with Google** → Google, then Home (or realm picker / invite request). **Playing on a TV?** → `/tv`. Back arrow → `/login` (itself). |
| `/verify-email` Check your email | Email me a code | **Enter the realm** → Home, `/namespace-picker` or `/request-invite` (server decides). **Send a new code** (stays). **Use a different email** → `/login`. Without a pending code → `/login`. |
| `/namespace-picker` Choose Your Realm | Sign-in with several realms; losing access to the current realm | One button per realm → Home. No realms: **Sign out** → `/login`. Load error: message only. |
| `/request-invite` Request an Invite | Invite-only sign-in with an unknown email | **Send Request** → "request sent" message. Pending or sent: message and a GitHub feedback link only. Expired: error only. |
| `/accept-invite` Join realm | Invitation email link | **Join realm** → Home (full reload). Signed in as someone else: **Continue as the invited account**, **Cancel and stay signed in** → Home. Used/expired/revoked/disabled: **Open realm** → Home, or **Sign in** → `/login`. |
| `/tv` Sign in this TV | **Playing on a TV?**; a TV that was signed out (always, via `AuthGuard`) | Shows a QR code and code; approval elsewhere → Home. Expired/denied: **Get a new code**. TV sign-in off: **Sign in another way** → `/login`. |
| `/how-to-play` | Home **How to Play**; Get Me Rollin' link; public URL | Bottom button → Home (sign-in when signed out). External privacy and source links. |
| Realm gate stuck (`AuthUnavailable`) | Auth check fails | **Try again**. |

### Home and setup

| Screen | How you get there | CTAs and where they lead |
|---|---|---|
| `/` Home, empty realm | Sign-in; back arrows; Exit buttons | **GET ME ROLLIN'** → `/get-me-rollin`. **Roll the Bones** → loader, then `/session/:id`. **or start your own** → `/create-session`. **How to Play**, **Settings**. Invite tip: **Invite** (dialog), **Not now**. |
| `/` Home, populated realm | Same | **New adventure** → `/create-session`. **Roll the Bones** → loader, then `/session/:id`. Key `n` → `/create-session`, `?` → shortcuts. |
| `/` Home, adventure limit reached | Realm at its adventure cap | All start buttons replaced by "ADVENTURE LIMIT REACHED" and **Your Realm** → `/settings`. |
| Continue (Home) | Most recently played live adventure | **Play** opens the adventure or party assembly when empty. **Car mode** opens voice play. |
| Adventure card (Home) | Active Adventures list | **Enter →** → `/session/:id/recap` (`/session/:id/assembly` with no heroes). **Chronicle** (fallen) → recap. **🚗 Drive mode** → `/session/:id/car`. **⚔ Heroes** → assembly. **✎ Edit / ℹ Info** → edit dialog. **✕ Delete** → confirm dialog. **▼** details, hero popups. |
| Edit adventure dialog | Card **Edit** / **Info** | **Edit in wizard** → `/session/:id/edit-campaign`. **AI Generate**, **Save** / **Cancel** (stay on Home), save as template. Fallen: read-only, **Close**. |
| First-run wizard (overlay) | First visit; Settings **Replay First Setup** | **Next** / **Back** through its steps. Last step: **Let's Roll** → Home (then the Home tour), **Onboarding** → `/get-me-rollin`. |
| `/get-me-rollin` Get Me Rollin' | Home, first-run wizard | **Let's Roll!** → `/session/:id`. **How to Play**, **Settings** links. Limit or error: message with ✕ only. |
| `/create-session` New adventure chooser | Home buttons, key `n` | **Roll the Bones** opens a ready-made adventure. **From a template** appears for saved templates. **Manage templates** opens /templates outside TV mode. Flow choice (**Apprentice**: Idea, Difficulty, Pacing, Length, Heroes, Review; **Grognard**: Basics, World and tone, Villain, People and factions, Places, Clues and payoffs, Secrets, Trait themes, Encounters, Review). **Back** (on the flow choice → Home), **Next** / **Skip**, **Start over**. Review: **Create adventure** → assembly, or **Create and start** → `/session/:id` (assembly if starting fails). |
| `/session/:id/edit-campaign` Edit the Plan | Edit dialog **Edit in wizard** | Same wizard, prefilled. **Save changes** → Home. **Cancel** → Home. Ended or failed: message and **Back to adventures** → Home. |
| `/settings` | Home **Settings** / **Your Realm**; account menu; Get Me Rollin' link | Tabs (game, music, sound, voice). Your Realm, invite panel, images, **Assistant access tokens** → `/access-tokens`, signed-in TVs, **Replay First Setup** → Home with the first-run wizard, **Restart Tutorials**. **Save** → Home after 1.2 s, **Cancel** → Home. TV: **Sign out this TV** → `/tv`. |
| `/access-tokens` AI assistant access | Settings; consent page link | Request access, connect-with-sign-in address, **create**, **rotate**, **revoke**. Back arrow → Home. |
| `/oauth/consent` Connect an assistant | An assistant's sign-in | **Allow** / **Deny** → back to the assistant. No eligible realm: link to `/access-tokens`. Expired: message only. |
| `/link` Sign in a TV | QR code or address on the TV | Enter code → **Continue** → confirm: **Approve** / **Deny** → message and **Back to your adventures** → Home. Signed out → `/login`, then back here. |

### Adventure

| Screen | How you get there | CTAs and where they lead |
|---|---|---|
| `/session/:id/assembly` Assemble Your Party | Wizard **Create adventure**; card **Heroes**; **Enter** with no heroes | **+ Create New Hero** / **+ Add Another Hero** (hero form dialog), **+ Import from Past** (dialog), edit/remove hero, images toggle. **BEGIN ADVENTURE** → `/session/:id`. |
| `/session/:id/recap` Catch up | Card **Enter** / **Chronicle** | **TLDR**, **Movie**, **Origin** (fallen) views, each ending in a button → `/session/:id`. **Enter Adventure →**, **Skip - Jump straight in** → `/session/:id`. **Exit** → Home. No turns yet: opens on the origin story. |
| `/session/:id` Adventure | Recap, assembly, Quick Start, Get Me Rollin', wizard | Origin story first (enter → play). Action dock, party, inventory, chronicle drawer, gear popover (images, ideas, mute, shortcuts). **🚗 Car Mode** → car. **✕ Exit** (`q`) → confirm → Home. Konami code → terminal. Deleted adventure → Home. |
| Adventure ending (in `/session/:id`) | Final chapter ends | **Continue this world** (stays), **View Chronicle** → chronicle drawer, **Return Home** → Home. |
| Campaign Over (in `/session/:id`) | Party fell with no rescues left | **View Chronicle** → chronicle drawer, **Return Home** → Home. |
| `/session/:id/car` Car Mode | Card **Drive mode**; adventure **Car Mode**; terminal | Voice play. **Exit Car Mode** / **Exit to Standard Mode** → `/session/:id`. |
| `/session/:id/terminal` Terminal | Konami code on the adventure screen | Typed commands; car mode → car; Esc on empty input or exit → `/session/:id`. |

## Findings

Ranked by how much a player would notice.

1. **"Enter →" does not enter.** On a Home card, **Enter →** (tooltip "Enter adventure") opens the recap chooser, so every return to an adventure costs an extra screen and a second "Enter Adventure" tap. `getSessionEntryPath` (`frontend/src/lib/sessionRoute.ts`) returns the recap for both live and fallen adventures; the two branches are identical.
2. **Heroes on a running adventure shows "BEGIN ADVENTURE".** The card's **Heroes** button opens Assemble Your Party, whose main CTA says BEGIN ADVENTURE and calls start again even when the story is well under way. There is no "back to the adventure" button, only the banner arrow to Home, and the adventure screen itself has no way to reach hero management.
3. **One thing, many names.**
   - Guided start: **GET ME ROLLIN'**, "A guided adventure", and **Onboarding** in the first-run wizard.
   - Quick start: **Roll the Bones** on Home and in the chooser.
   - New adventure: **or start your own** in empty realms and **New adventure** elsewhere.
   - Car mode: **Car mode** on Home, **Car Mode** in the adventure.
   - Recap: **Chronicle** (card), tooltip "View session recap", while **View Chronicle** and **Chronicle** inside the adventure open the chronicle drawer.
   - Heroes: **Heroes**, "Manage heroes", **Assemble Your Party**.
   - Settings: **Settings** and **Your Realm** both open `/settings`.
4. **Two editors for one adventure.** The Home edit dialog edits DM Prep as text, and its **Edit in wizard** opens a second editor (**Edit the Plan**) for the same DM Prep. Either one saves back to Home, and the wizard's Cancel drops back to Home rather than to the dialog.
5. **Roll the Bones failures.** Home and the chooser show the same error. Realm limits link to Settings.
6. **The adventure limit's button does not say what it does.** At the cap, Home replaces Get Me Rollin', Quick Start and the wizard with "delete one to start another" and a **Your Realm** button. That button opens Settings, where the player can ask for more adventures, but its label says neither "ask for more" nor anything about deleting. Get Me Rollin' shows the same limit as a bare message with no link at all.
7. **Unknown address shows a blank page.** The signed-in routes have no catch-all, so a mistyped or old URL renders nothing at all: no banner, no back arrow, no Home link.
8. **The sign-in page's back arrow goes nowhere.** On `/login` while signed out, the banner arrow navigates to `/login`. The public How to Play page is not linked from sign-in either, so a signed-out visitor cannot find it.
9. **Settings always returns Home.** **Save** and **Cancel** both go to Home, even when Settings was opened from Get Me Rollin' (which loses the guided start) or from an adventure. AI assistant access, opened from Settings, has only the banner arrow to Home, not back to Settings.
10. **Car mode from Home exits into the adventure.** Opening **Drive mode** from Home and pressing **Exit Car Mode** lands on the adventure screen, not back on Home.
11. **A former TV cannot reach normal sign-in.** Once a browser has been a TV, signing out always lands on `/tv`, and while a code is shown there is no link to the normal sign-in (only when TV sign-in is turned off).
12. **Invite request ends in a dead end.** After **Send Request**, or when a request is pending, the page has only a message and a GitHub link: no sign out, no "use another email". An expired request session shows an error with no sign-in button.
13. **Message-only states.** These show text with only the banner arrow as a way out:
    - realm picker load error (no retry);
    - `/link` when TV sign-in is off, or when opened on a TV;
    - assistant consent with an expired request;
    - invitation errors (network, rate limit). An invitation that no longer works offers **Sign in** even to someone already signed in.
14. **A deleted or missing adventure returns Home without a word.** The adventure screen sends the player to Home after its event stream fails repeatedly, with no message.

Not findings: the terminal is deliberately hidden behind the Konami code, and adventures made through an AI assistant appear on Home like any other (no heroes: **Enter** opens assembly).
