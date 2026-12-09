# GO CERTIFY

GO CERTIFY distributes student-specific GMetrix practice codes and ITS certification codes. Students sign up with a University of the Assumption Google account. Google must confirm the address is a verified `@ua.edu.ph` Workspace account, and that address must already be on a class list. Password sign-up remains available until `SSO_REQUIRED=true`, for local setup and accounts created before Google sign-in. Existing passwords continue to work. There is no email delivery: codes, reviews, and account changes appear in Updates. Users can apply for teacher access; an admin approves or rejects applications. Teachers manage their own classes and reports, while admins can view all classes and reports and can change roles or suspend accounts.

**Security warning:** Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `SSO_REQUIRED=true` before real student data or certification codes are used. Until password sign-up is turned off, a person who knows a listed email can still register as that student. Google sign-in rejects accounts whose hosted domain is not `ua.edu.ph`.

The existing responsive light/dark interface is retained. Set `VITE_ENABLE_MOTION=false` to disable the optional motion enhancements.

## Tech stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, React DOM, React Router 7, Vite 8, React Bootstrap 2, Bootstrap 5 |
| Interface | Lucide React icons, Motion and `@animate-ui/react` for press animation, SweetAlert2 for confirmations, zxcvbn for password strength |
| Reports | jsPDF and jspdf-autotable for PDF; CSV and Excel are built in the app |
| Backend | Node.js 22, Express 5, cookie-parser, Helmet |
| Data | MongoDB with Mongoose 9; CSV parsing with csv-parse |
| Sign-in | Google OAuth for verified `@ua.edu.ph` Workspace accounts, plus password sign-in. Passwords are hashed with Node's scrypt. Sessions use an HTTP-only cookie |
| Protection | AES-256-GCM for names and codes, via Node's `crypto` and `APP_SECRET` |
| Tests | Vitest, jsdom, Supertest |
| Hosting | Two Vercel projects from this repository: the Vite app at the root, and the API with its root directory set to `backend`. MongoDB Atlas holds the data |

The browser never stores a backend URL. It calls `/api` on the same origin. Vite proxies that path to `http://127.0.0.1:3001` during local development. The root `vercel.json` rewrites `/api` to the deployed API.

## Dependencies

Versions are the ranges declared in the package files. Install the frontend set from the repository root and the backend set from `backend/`.

### Frontend (`package.json`)

Runtime:

| Package | Version |
| --- | --- |
| `@animate-ui/react` | `^2.4.6` |
| `bootstrap` | `^5.3.3` |
| `jspdf` | `^4.2.1` |
| `jspdf-autotable` | `^5.0.9` |
| `lucide-react` | `^1.87.0` |
| `motion` | `^14.14.0` |
| `react` | `^19.1.0` |
| `react-bootstrap` | `^2.10.9` |
| `react-dom` | `^19.1.0` |
| `react-router-dom` | `^7.4.1` |
| `sweetalert2` | `^11.17.2` |
| `zxcvbn` | `^4.4.2` |

Development and tests:

| Package | Version |
| --- | --- |
| `@vitejs/plugin-react` | `^6.3.1` |
| `jsdom` | `^29.1.1` |
| `supertest` | `^7.3.2` |
| `vite` | `^8.4.1` |
| `vitest` | `^5.1.2` |

### Backend (`backend/package.json`)

| Package | Version |
| --- | --- |
| `cookie-parser` | `^1.4.7` |
| `csv-parse` | `^7.0.3` |
| `express` | `^5.3.0` |
| `helmet` | `^8.3.0` |
| `mongoose` | `^9.13.2` |

The API also uses Node built-ins: `crypto` for passwords and encryption, and the test runner from the root package. The backend package has no separate development dependencies.

## Requirements

- Node.js 22.12 or newer in the 22.x release line, and npm
- MongoDB (local or MongoDB Atlas)

## Configuration

Copy `backend/.env.example` to `.env` in the repository root for local development and set these variables:

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string, including a database name |
| `APP_SECRET` | A random secret of at least 32 bytes, used for encryption |
| `APP_ORIGIN` | Exact browser origin, without a trailing slash; use `http://localhost:5173` locally and HTTPS in production |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID. The authorized redirect URI is `{APP_ORIGIN}/api/auth/google/callback` |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret. Keep it only on the server |
| `SSO_REQUIRED` | Set to `true` in production so new accounts must use UA Google. Leave unset locally |
| `VITE_ENABLE_MOTION` | Optional frontend motion switch; `false` disables motion |

Generate a secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Keep it private and backed up. **Do not change or lose `APP_SECRET` without migrating encrypted data:** existing assignment codes and encrypted names cannot be decrypted with a different secret. Never put secrets in `VITE_` variables, source control, or CSV files shared beyond the intended staff.

The GO CERTIFY rebrand preserves the existing encryption key derivation, session cookie, and saved theme identifiers for compatibility.

Passwords are hashed with scrypt; names and assignment codes are encrypted with authenticated AES-256-GCM. Email addresses, class details, and self-reported results remain searchable data in MongoDB and are not application-encrypted. Use TLS for database connections, provider-managed encryption at rest, restricted database access, and appropriately protected backups and CSV exports. Reports contain student information and should only be shared with authorized staff.

Create a MongoDB Atlas database user with suitable database privileges and allow the deployment to reach the cluster. Atlas is separate from Vercel. For Atlas network access, follow MongoDB's guidance for your security requirements; Vercel's serverless connections may not have fixed outbound IPs.

## Local development

```sh
npm install
cd backend
npm install
cd ..
npm run dev:api
```

In another terminal:

```sh
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` to the Express server on port 3001. Keep `APP_ORIGIN` aligned with the actual browser origin.

Signed-in users visiting home, sign-in or sign-up are redirected to their role's workspace. A role-aware sidebar provides workspace navigation; on smaller screens, open it with the Workspace menu button. The profile menu contains settings, current in-app updates and sign-out. Profile settings can change names and passwords; email and role are read-only. Password changes require the current password and sign out other sessions.

All accounts are created as students. The first account on an empty database can register without a class list, so an operator can create the initial account and then change its `role` to `admin` in MongoDB's `users` collection. After any account exists, sign-up requires the email to already be on a class. Add a later administrator or teacher email to a class first, let that person sign up, then change the role in the database if administrator access is required. Verify the account belongs to the intended person before changing its role. Sign out and sign back in to refresh the navigation. Existing administrators keep their roles.

Teachers whose email is already on a class can register, apply from their dashboard, and wait for an admin decision in Teacher applications. Admins have separate sidebar pages for school years, certifications, users, applications and class oversight. The user directory supports email search, role filtering, role changes, and suspension. A change requires a reason, is stored in the audit log without certification codes, and signs that account out. An administrator cannot change their own account, and the last active administrator cannot be removed. Management, staff and report tables show at most 15 records per page, while CSV exports include all matching records. School years can be renamed, archived or restored; years used by classes cannot be deleted. Existing class year values remain linked when a year is renamed. New classes require an active school year and certification type. A certification's name can be changed, but its identifier stays fixed so existing classes and CSV imports remain linked. Archiving a certification prevents new classes from using it; existing classes, imports, codes, and reports remain available. Existing SheetBest data is not migrated.

Each class has a year, section, and exam type. Teachers see classes they own or are assigned to; admins can view all classes. The Classes page is a directory with create, edit, archive, restore, and delete actions. Delete is limited to the class owner or an administrator, and only before any codes are assigned; classes with codes must be archived. Teachers and admins can change a class certification after codes are assigned. Existing assignments keep their codes and follow the new certification. Opening a class goes to its own page, with separate Roster, Teachers, and Import codes sections. Authorized class staff receive the current practice and certification codes on the roster response so the code dialog can show and copy them; those plaintext codes are not written into change reasons or import history. Owners and admins can add approved co-teachers. Assignments from before enrollment was introduced remain visible in the roster. Imports also add students to the class. Removing a student with assigned codes is blocked. Archived classes remain visible but cannot receive new enrollments, imports, or code changes. Import history and older unassigned codes are on the Imports page.

Students can mark a practice code complete, and can report passed or failed for certification codes after a confirmation. They may optionally provide an exam date and correct results later. Replacing a certification code keeps the earlier attempt and clears the current result for the new code. Staff can import a roster-only CSV, move a student and their codes to another active class with the same certification, and import official results that stay separate from the self-reported result. Each submission requires teacher review; teachers can verify it or request correction. Teacher review is not an official certification-provider verification. Result changes are kept in history; existing reports from before history was added may not have earlier events. Practice codes cannot be marked. Reports include review and code status and count self-reported outcomes; pass rate uses only reported pass/fail results. CSV, Excel, and PDF downloads follow the filters on screen and include the summary, class totals, and student statuses. Excel headers are colored; CSV is plain text and cannot store colors. These files contain student details and should be handled as sensitive data.

Staff can replace or revoke assigned codes with a reason. Replacing a certification code keeps the earlier attempt and clears the current result for the new code; revocation hides the code from the student while retaining the record. Change history stores reasons and actors, not previous plaintext codes. Do not include codes or other sensitive information in change reasons. The profile menu's Updates page is an in-app inbox. Items can be marked read. It records new codes, review requests, official results, transfers, and account changes. It does not send email.

## CSV import

Download the template from a class's Import codes page. It has these columns, in order:

```csv
student_email,code_type,code
student@ua.edu.ph,gmetrix,example-practice-code
student@ua.edu.ph,its,example-exam-code
```

Choose the class before uploading. Use `gmetrix` for practice or `its` for certification; the selected class determines the exam type. The previous four-column CSV format is also accepted if its `exam_type` matches the class. Files may contain up to 500 rows and 1 MB. Student emails must end in `@ua.edu.ph`. A student may receive one code of each type per class; separate classes may assign their own codes for the same exam.

Preview the file before importing; the preview never displays codes and does not save rows. Valid rows are saved even when other rows are rejected. Completed import summaries and downloadable error reports are available in the staff workspace. If a database error or interruption makes a row's outcome uncertain, retry the same file: the duplicate constraint prevents a second assignment for the same combination. Imports are not atomic and can be partially completed.

## Upgrading existing installations

Back up the database and `APP_SECRET` first. Stop old application instances and writes during the upgrade: the new server automatically replaces the old global assignment uniqueness index with a class-scoped unique index on first connection. The MongoDB account needs permission to manage indexes. Do not run old and new application versions against the database simultaneously.

Existing assignments without a class are preserved but hidden from students and excluded from reports. In the staff workspace, select a class with the matching exam type and add each existing assignment to that class. Teachers can assign only codes they originally imported to an accessible class; admins can assign any existing code to any matching class. Existing accounts without names can add them in profile settings.

School years already present in classes appear in management without rewriting class records. Existing assignments are included in rosters even if they predate explicit enrollment records. New collections and indexes are initialized on connection; the database account needs the corresponding permissions.

## Backup and recovery

Configure database backups and keep the encryption secret separately in a restricted secret store. Before upgrading, record the current frontend and backend deployment versions and take a backup. Restore backups only into an isolated environment first, using the corresponding secret, and verify that records can be decrypted and critical workflows work before relying on recovery. Roll back both deployments together if an upgrade fails, and do not point incompatible old and new deployments at the same database. These are operator procedures; backups, restore drills, monitoring and rollback are not configured by this application.

## Vercel deployment

Deploy two projects from the same repository:

1. Create a backend project with **Root Directory** set to `backend` and Framework Preset set to **Other**. Configure `MONGODB_URI`, `APP_SECRET`, and `APP_ORIGIN` in the backend project's environment variables. Set `APP_ORIGIN` to the exact frontend origin, such as `https://ua-go-certify.vercel.app`, without a trailing slash. Deploy and note the backend project's stable production URL. If Vercel Deployment Protection is enabled, configure it so the frontend can reach the backend.
2. In the frontend Vite project, keep the repository root as its Root Directory. The external rewrite in the root `vercel.json` sends API requests to `https://ua-go-certify-45op.vercel.app` while keeping browser requests and session cookies on the frontend origin. If you deploy a different backend, update that rewrite to its stable HTTPS URL and redeploy the frontend. Never set the rewrite destination to the frontend URL.
3. Check both the direct backend `/api/auth/me` and the frontend `/api/auth/me`. A signed-out response should be JSON HTTP 401. The backend root and source paths such as `/index.js` must return 404 rather than exposing source files. Then verify signup and signing in through the frontend. An API 404 may indicate a routing or deployment issue; check the corresponding project's runtime logs for a 500.

Both projects use Node.js 22. Use a separate Atlas database and `APP_SECRET` for each environment. Preview deployments need their own matching frontend origin, backend configuration, and frontend rewrite destination. Preserve the existing `APP_SECRET` and database when moving an existing deployment, or encrypted data will be unreadable. Update frontend and backend settings before deploying; the old production deployment continues serving until the new frontend deployment succeeds.

Before any real use, restore email ownership verification and verify signup, administrator access, teacher access, a small CSV import, and student-only code access on the deployed domain. Deployment and Atlas connectivity require the operator's accounts and have not been verified by the local tests.

## Checks

```sh
npm test
npm run build
npm audit
```

The API integration test is skipped unless `UA_CERTIFY_TEST_MONGO` points to a dedicated local MongoDB server, for example `mongodb://127.0.0.1:27971`. It creates and removes a uniquely named test database. Do not point it at a shared or production server.

There is no password-reset email and no live Certiport or GMetrix connection. Official results are a staff CSV kept beside the self-reported result. Keep access to an active administrator and establish an operational recovery process before production use.

Automated backup and monitoring services are not implemented.
