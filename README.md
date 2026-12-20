# Register

A desktop app for indexing parish records and researching people across sources. Each appearance of a person belongs to an entry. Two appearances share a research identity only after a human confirms a link. Edits retain prior revisions and the original legacy values.

## Open your library

On Apple silicon, open `release/Register-darwin-arm64/Register.app` after packaging. Keep the app there to use the same `data/` directory as this checkout. **Library** shows the active folder and snapshot checksum. Quit Register before rebuilding it. Rebuilding replaces the bundle under `release/` and leaves `data/` intact.

If you move just the app to Applications, the default library root changes to `~/Library/Application Support/gene-electron/data`. First create a complete backup in the original app. Choose **Restore backup** at first launch in the new location. Use just one active copy for editing. The two locations do not synchronize. A root override via `GENE_LIBRARY` must be the parent of `library/` and `current`.

The local Mac build is ad hoc signed for this machine. Public distribution and notarization are separate steps.

## Index an entry

1. In **Books**, create a book and add JPEG, PNG or PDF scans with **Files** or **Folder**. Import copies originals by checksum and renders PDF pages locally. The limit is 200 MB per file. The folder picker reads its top level. Add the folio, notes and page status, then **Save page**.
2. Start a birth, marriage or death from that page. For an existing record, find it in **Register** and choose **Attach scan**. For a citation without an image, use **New entry** and fill in the source and citation.
3. Use **Select area** to mark the entry or particular words. You can attach multiple areas or pages and compare scans. Keep the literal transcription, translation, original names, ambiguous characters and marginal comments. Store a baptism or burial separately when it has its own date or place.
4. Add every participant, even when a name is unknown. For example, enter a witness with status `Widower` and occupation `Soldier`. Add a relationship from that witness to the bride with predicate `Nephew` and the source wording. Use a fact for further attributes and cite the supporting region. Check suggested relationships before adding them.
5. **⌘S** saves. **⌘Enter** saves and starts the next entry with the same source, year and page. Numeric entry numbers advance. Return to unfinished edits under **Review → Local drafts**. History shows previous revisions, the imported row when available, and the option to restore an earlier reading as a new revision.

## Find and compare

- Search the register by text or internal reference such as `M1` in the synthetic test library. B, M and D precede the old row ID, which is different from the written entry number. Use the filter button for years, source, participants, relationships, places and review status. The given name, surname, role and status filters refer to one participant. General text can occur anywhere in an entry.
- **Variants** includes dictionary groups. Use **Exact** to find literal question marks and asterisks. **Wildcard** treats `?` as one character and `*` as any sequence. **Fuzzy** adds similar dictionary spellings. Saved searches are local to the desktop profile.
- **Review → Check details** highlights possible duplicate numbers, uncertain readings and unusual values. Imported entries start as Indexed. Verify them against evidence. Historical defaults and implied statuses still need interpretation. No missing surnames, dates or sources are filled from another entry.
- Click a participant or open **Research**. Compare candidate entries and conflicts, then save a lead, confirm an identity or reject it with a reason. Remove links to separate identities. The family tree follows relationships within records and combines appearances across confirmed identities. Approving an entry leaves identity decisions separate.
- **Dictionaries** manages names, surnames, localities and spelling groups. Changing a group leaves source text intact. **Map** uses local coordinates and surname occurrences. Enabling online tiles requests the displayed area from OpenStreetMap.

## Back up and recover

**Library → Back up library** creates a new folder with a SQLite snapshot, media, original legacy snapshot and migration report when present, plus a SHA-256 manifest. Keep a copy on a separate drive. Use **Restore backup** and select the folder containing `manifest.json`. Register checks hashes and database integrity, restores a separate directory, switches `data/current` and leaves the prior library in place. Restore turns off agent access.

Use a backup to transfer the complete library. JSON with media is for independent access, CSV follows current register filters, and GEDCOM is a limited export of confirmed identities with names, selected birth and death information and references. Read `scope.txt` for omissions. Keep backups, exports, images and databases out of Git. The local files are unencrypted.

## Optional MCP indexing

Manual use needs no AI service. Register provides a stdio MCP server. A separate vision-capable client does the reading. The desktop app owns the database. Closing it or disabling agent access stops the bridge. An agent cannot approve an entry, confirm an identity, issue SQL or request arbitrary files through these tools.

1. Install dependencies and run `yarn build` in this checkout. From the same directory, print the two absolute paths needed by your client's stdio configuration.

   ```sh
   node -p 'process.execPath'
   node -p 'require("node:path").resolve("dist-electron/src-electron/mcp.js")'
   ```

2. Use the first path as the command and the second as its sole argument. For clients that use an `mcpServers` JSON map, substitute the paths in this example. Invoke Node directly so the protocol stream contains no package-manager output.

   ```json
   {
     "mcpServers": {
       "register": {
         "command": "/absolute/path/to/node",
         "args": ["/absolute/path/to/gene-electron/dist-electron/src-electron/mcp.js"]
       }
     }
   }
   ```

   The default client uses this checkout's `data/`. If the app uses another library root, give the client the same absolute `GENE_LIBRARY` environment variable.
3. In **Books**, check **Assign this page to the agent** and **Save page**. In **Library**, choose **Enable local agent** for this session. Assignments persist until unchecked. Anyone running a compatible client as this local user can access the enabled socket. They can search and read non-archived entries across the library, look up variants, and read images of assigned pages. A client using an online model may send that material off this Mac.
4. Start with one assigned page. Give the client the [indexing instructions](INDEXING.md). Open **Review → AI drafts**, compare the text with the scan, fix errors and approve. Disable the agent when finished. The bridge logs successful calls and retains submitted payloads.

There is no built-in handwriting model or unattended batch worker. The automated tests use generated material. Measure transcription quality against real pages before expanding a batch.

## Development and migration

Use Node 24.22.1 and Yarn Classic 1.22.22 on macOS. SQLite is provided by Node and Electron. No separate HTTP database service is needed.

```sh
yarn install --frozen-lockfile
yarn build
yarn start
```

On a fresh checkout choose a closed legacy database, an empty library or a backup at first launch. For the sibling `../main.db` layout you can also run the following before starting Register.

```sh
yarn migrate
yarn verify
```

Migration opens the source read-only and rejects a WAL or rollback journal. Close any legacy writer first. It stages a new library, copies the exact source to `original.sqlite`, retains each original row in `legacy_rows` and builds the entry, participant, relationship and dictionary indexes. It compares every raw field, initial dictionary and imported revision, checks SQLite integrity, and verifies the source and snapshot hashes before publishing the directory. See `data/library/migration.json`. A repeated import verifies the existing library and stops if the source differs. It never synchronizes subsequent changes from the old app.

| Command | Purpose |
| --- | --- |
| `yarn dev` | Start Vite on loopback and Electron. Restart after main-process changes. |
| `yarn test` | Exercise migration, searches, links, drafts, agent permissions, backups, restore and exports on fixtures. |
| `yarn test:electron` | Build and run the desktop integration test with a temporary library and a live local MCP client. |
| `yarn package:mac` | Create and verify the ad hoc signed Mac app for the build machine's architecture. |
| `release/Register-darwin-arm64/Register.app/Contents/MacOS/Register --check-library` | With Register closed, load the production renderer in read-only mode and print the folder and counts. |

The React UI lives under `src/`. See [shared types and validation](src/types/model.ts), [desktop IPC](electron/main.ts), [migration](src-electron/migrate.ts), [SQLite store](src-electron/store.ts), [search](src-electron/search.ts), [backups and exports](src-electron/files.ts) and [agent operations](src-electron/agent.ts). The package script stages only compiled code, runtime validation and metadata. The MCP client adapter runs separately from this checkout.
