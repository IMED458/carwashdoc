# საგრანტო კონტროლი — სამრეცხაო

„აწარმოე საქართველოში" გრანტის ფარგლებში ავტომანქანის თვითმომსახურების სამრეცხაოს
ხარჯების კონტროლის სისტემა.

მთელი მონაცემი ინახება **Firebase Firestore**-ზე. ლოკალურად ინახება მხოლოდ აქტიური
სესიის მომხმარებლის ID.

## ლოკალურად გაშვება

წინაპირობა: Node.js

```bash
npm install
npm run dev
```

გაიხსნება `http://localhost:3000`.

## პირველი შესვლა

პირველ გაშვებაზე ავტომატურად იქმნება ერთი ადმინისტრატორი:


დანარჩენ მომხმარებლებს ადმინი ქმნის აპლიკაციიდან — **პარამეტრები → მომხმარებელთა მართვა**.

## Build

```bash
npm run build
```

შედეგი — `dist/` საქაღალდეში.

## RS.GE: ზედნადებები და ანგარიშ-ფაქტურები

`.github/workflows/rs-sync.yml` ყოველ ~30 წუთში უშვებს `scripts/rs-sync/index.mjs`-ს: კითხულობს მიღებულ
ზედნადებებს და ფაქტურებს. თუ შესყიდვა უკვე ხელითაა შეყვანილი — აბამს მას და ავსებს ცარიელ ველებს (`match.mjs`);
თუ არა — ქმნის მიმწოდებელს, ხარჯს და „დასაზუსტებელ" გადახდას. RS.GE-ზე არაფერს ცვლის.

- Secrets (Settings → Secrets and variables → Actions): `RS_SERVICE_USER`, `RS_SERVICE_PASSWORD`
- ტესტები: `node --test scripts/rs-sync/sync.test.mjs scripts/rs-sync/reconcile.test.mjs scripts/rs-sync/gaps.test.mjs`
- რეპო საჯაროა, შესაბამისად Actions-ის ლოგიც: სკრიპტი მხოლოდ რაოდენობებს ბეჭდავს.
- `FIREBASE_SYNC_PASSWORD` — სინქრონიზაციის საკუთარი ანგარიში, საჭიროა ბაზის დახურვის შემდეგ.

## უსაფრთხოება

შესვლა — Firebase Authentication (Email/Password), უფლებები — `members/{uid}`, წესები — `firestore.rules`.
წესები ხელით ქვეყნდება: Firebase Console → Firestore → Rules. ტესტები: `.github/workflows/security.yml`.

პირველი ჩართვის რიგი (სხვა რიგით მომხმარებლები ვერ შევლენ):
1. Console → Authentication → Email/Password ჩართვა
2. `node scripts/security/migrate.mjs run <ფაილი>` — ანგარიშები არსებული ჰეშებიდან, პაროლები უცვლელია
3. `FIREBASE_SYNC_PASSWORD` secret
4. `firestore.rules` გამოქვეყნება, შემდეგ `migrate.mjs check`
