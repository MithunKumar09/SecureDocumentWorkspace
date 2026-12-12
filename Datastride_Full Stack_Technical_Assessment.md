**DATASTRIDE** **ANALYTICS**  

Secure Document Workspace

AI-assisted technical assessment   |    Timebox: 2.5 hours

---
# 1. Objective
Build a web application where people upload, manage and share documents according to their role and the permissions given on each document. You may use any AI tools you like. We are evaluating whether you can build something correct and safe, explain the decisions behind it, and prove that it works.

Requirements describe what the system must do, not how. Choosing the how, and defending it, is part of the assessment.
# 2. Technology
- **Required:** TypeScript, MongoDB, and server-side APIs.

- **Application stack (choose one):** Next.js as a full-stack application, or React for the frontend with Express.js for the backend. Whichever you choose, all access decisions must be made on the server.

- **Storage:** files are kept on the local server for this exercise. No cloud account or deployment is needed.

- **Out of scope:** registration, password reset, SSO.
# 3. Users and roles
Provide a simple login with four seeded accounts and list the demo credentials in your README.

| **User** | **Role** | **Intent** |
| --- | --- | --- |
| Alice | Admin | Full oversight of all documents and users. |
| Bob | Editor | Can add and manage their own documents. |
| Charlie | Editor | Same as Bob; used to test separation between users. |
| David | Viewer | Can only see what others make available to them. |
Admins can manage everything. Editors can upload and manage documents they own. Viewers can never create, change or remove anything, regardless of what is shared with them. A document-level permission can never give a person more power than their role allows. Where this brief is silent, make a reasonable decision and record it under Assumptions in your README.
# 4. Core requirements
## 4.1 Documents
- Upload and download PDF, CSV and TXT files up to 5 MB each. Anything else must be rejected with a clear message.

- Keep the filename, owner, type, size, created date and updated date for every document.

- Show each user a searchable list of the documents by filenames that they are allowed to see, filterable by file type, with actions that match their role.

- Allow authorized users to delete documents (see 5.1 for how deletion behaves).
## 4.2 Sharing
- Owners and admins can give specific users access to a document, and take it away again.

- Two access levels exist: Can view and Can edit. Viewers can never be given edit access.

- Editors can share but only give view access to someone else.

- A document someone is not allowed to see must be invisible to them in every way: in lists, search, counts, and direct requests.
## 4.3 Versions
- A person with sufficient rights can upload a new version of a document without losing the earlier ones.

- Show version history with who uploaded each version, when, and its size. Authorized users can download earlier versions.

- The same access rules apply to every version of a document.
## 4.4 Interface
- A clean, responsive workspace covering login, listing, upload, download and sharing.

- Clear loading, empty, validation and error states. Everything persists across a page refresh.
# 5. Required challenge features
These are the core of the assessment. Each is described only by the behavior we expect.
## 5.1 Soft delete and restore
- Deleting a document moves it to a trash area instead of erasing it. 

- The people with account who had only view/edit access to the document can see the name of the document in their doc list, and who deleted that and when.

- The owner and admins can see content of trashed documents, restore them, or remove them permanently.

- Trashed documents are permanently removed automatically after 7 days.

- Restoring a document brings back its versions and its sharing exactly as they were.
## 5.2 Temporary view-only share link
An owner or admin can create a link that lets a person without an account look at a document for a limited time.

- The creator chooses how long the link works (for example 15 minutes, 1 hour, 24 hours).

- Whoever opens the link can view the document and nothing else: no editing, no sharing, no browsing of other documents.

- When the time is up, access ends. A person who is already looking at the document when time runs out loses access too, and sees a clear “link expired” message.

- The creator can end a link early and can see which links are active for a document.

- Decide for yourself how strictly “view only” can be enforced (for example, whether viewing also allows saving a copy, etc) and state what you chose and why.
## 5.3 Role changes take effect immediately
- If an admin changes someone’s role, that person’s abilities change on their very next action, including when they are already signed in.

- Give admins a simple way to change a user’s role.
## 5.4 Groups
- Admins can create groups of users, and documents can be shared with a group as well as with individuals.

- A person’s access is the combination of everything granted to them directly and through their groups. Where two grants differ, the person gets the more generous one, still within their role limits.

- Removing someone from a group removes the access that came from it straight away.
## 5.5 Simultaneous uploads
- If two people upload a new version of the same document that start before either completes, both uploads must be handled correctly. The history must stay consistent and no uploaded file may be lost or left unreferenced.
## 5.6 Automated authorization tests
- Provide tests you can run with a single command that prove who can and cannot do what. Cover every role against every action, including attempts to reach other people’s documents by guessing identifiers.

- Include tests for trash, temporary links, group removal and role changes.
# 6. Architecture design (written)
Add a document named ARCHITECTURE (README section or separate file). Aim for two to three pages, with at least one diagram. It should be written before or while you build, not after. Answer the following in your own words:

| **#** | **Question** |
| --- | --- |
| 1 | Draw the main parts of your system and how a request flows from the browser to the stored file and back. |
| 2 | Describe your data model. What do you store, where, and why did you shape it this way? How do you find the documents a given person may see, and how does that stay fast as the number of documents grows? |
| 3 | Explain how you decide, for every request, whether someone is allowed to do something. Where does this logic live, and how do you make sure no route can forget it? |
| 4 | Describe the full life of a temporary link: creation, use, expiry, early ending, and what the recipient can and cannot do. What could go wrong, and what did you decide to accept? |
| 5 | Describe the full life of a deleted document, including what happens to its files, versions, sharing, and links. |
| 6 | Explain how role and group changes are felt by people who are already signed in. |
| 7 | Describe what can go wrong when something fails halfway through an operation such as an upload, a new version or a permanent delete, and how your design copes. |
| 8 | Describe how you would run this on AWS for real use: where files and data live, how downloads are kept private, how secrets are handled, and how it is deployed. |
| 9 | What would stop working if the application ran as several copies behind a load balancer, and how would you fix each problem? |
| 10 | What did you deliberately leave out, and what would you build next? |
# 7. Threat-model note
In 5 to 10 lines, list the ways a malicious or careless user could try to misuse your system, which ones you defended against, and which ones you chose not to handle and why.
# 8. Optional extras
Only attempt these after everything above works. They do not replace core correctness.

- A record of important actions (uploads, downloads, deletions, sharing, link creation) with an admin-only view.

- Inspecting an uploaded CSV with a separate small service and showing the row count, column count and column names, including when that service is unavailable.

- Storing files in an S3-compatible service that runs locally, without changing the rest of your application.

- **Dockerize your application (bonus, see section 10).** Include the Docker files needed to build and run the whole application (every service, including the database), with a single command.
# 9. What to submit
Stop precisely at the time told and submit what you have, even if it is incomplete. Incomplete but honest is better than unfinished but claimed as done.

| **Item** | **What we expect** |
| --- | --- |
| Source repository | Complete code with setup steps, seed steps, demo credentials and a template for environment settings that contains no secrets. |
| Docker files (bonus) | Files that let us start the full application, including the database and seeded demo users, with one documented command. Document the command in your README. Do not put secrets in the images or files. |
| Architecture design | The document described in section 6. |
| Threat-model note | As described in section 7. |
| Complete AI history | Every prompt you gave, every response you received, your follow-up instructions and your debugging exchanges for this task, as an export, shared link or transcript. Include the whole conversation, not selected highlights. Remove secrets and unrelated conversations. |
| Decision notes | Your key technical decisions, AI-generated code you corrected or rejected and why, and how you verified your work. |
| Demo | Screenshots or a short recording showing the main flows, the temporary link expiring, trash and restore, and an access restriction being enforced. |
| Known limitations | An honest list of what is incomplete, buggy or not handled. |
# 10. How we evaluate


| **Area** | **Weight** |
| --- | --- |
| Authorization and API correctness | 30% |
| Required challenge features (trash, temporary links, groups, role changes, simultaneous uploads) | 20% |
| Architecture design and threat-model note | 15% |
| User interface and usability | 10% |
| Data design | 10% |
| AI-assisted development and verification (history, corrections, tests) | 10% |
| Code quality and error handling | 5% |
**Bonus:** Candidates who include working Docker files earn up to 5 extra points on top of the total above. To earn them, the application must start and be usable from a clean checkout using only the documented command. Docker files that do not work earn nothing, and a bonus never makes up for missing core requirements.

We read your AI history to see how you directed the tool, what you questioned, and what you fixed. Accepting everything the tool produced without checking it will count against you. Being open about what the AI got wrong will count in your favor.
