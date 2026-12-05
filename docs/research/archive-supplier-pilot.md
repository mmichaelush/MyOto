# ספקי ארכיונים ופיילוט מקומי

## פרטי קשר ובקשות מוכנות לשליחה

הטיוטות ממתינות לאישור. אפשר לבקש תחילה מידע על חלוקה והרשאה, בלי לצרף רשומות רכב, מזהים, פרטי כניסה או נתיבים מקומיים.

- **OVER / גרסאות לעם.** ערוץ הספק הוא פרטי הקשר בעמוד הרשמי. בבקשה לציין את מזהה החלק ואת מזהה משאב משרד התחבורה. [עמוד אודות וקשר](https://www.over.org.il/about) · [הוראות API](https://www.over.org.il/api)
- **Factonium Corporation.** הקטלוג הרשמי מציג ממשק התחברות ו־API, ולא נמצא ערוץ תמיכה ציבורי שאפשר לאמת. אם קיים חשבון מורשה, יש להשתמש בערוץ התמיכה שבו או לבקש מהספק לזהות את ערוץ המענה. [קטלוג רשמי](https://factonium.com/en-us/datasets/search/f/category-property-ownership-data-11-jurisdiction-ulyanovsk-633/) · [דף מאגר היעד](https://factonium.com/en-us/datasets/view/41f31c4e-7e43-49cf-b670-cd276227b74f/) · [מרשם התאגידים של דלאוור](https://icis.corp.delaware.gov/ecorp/EntitySearch/NameSearch.aspx)
- **מקור ממשלתי משלים.** כשמבקשים תיעוד של הקשר בין מדידה לטסט, או תמצית מצרפית לפי מועד עלייה לכביש, ניתן לפנות בנפרד למשרד התחבורה. [טופס פנייה ל־data.gov.il](https://data.gov.il/he/contact-us) · [אגף טכנולוגיות דיגיטליות ומידע](https://www.gov.il/he/departments/units/information_systems_division)

### OVER

> שלום, אנחנו בודקים את כיסוי נתוני מד־האוץ בפרויקט MyOto. נשמח לקבל נתיב גישה מורשה לחלק `odometer-2026-10-0005` של משאב `56063a99-8a3e-4ff4-912e-5966c0279bad` לצורך פיילוט מקומי בלבד. אנא אשרו את הגרסה, SHA-256 של הקובץ אם קיים, משמעות מועדי התצפית, ושיטת החלוקה של חמשת החלקים (מפתח, טווחים, סדר וחפיפה). נודה לתנאים לאחסון מקומי, התאמה למאגרים מורשים אחרים, ולפרסום ספירות מצרפיות בלבד. אם מסלול ההורדה הישיר אינו זמין, האם יש מסלול יצוא מורשה? אין צורך לשלוח רשומות רכב בדוא״ל.

### Factonium

> Hello. MyOto is evaluating historical Israeli vehicle odometer coverage. Could you share the version manifest and an authorized local pilot route for the dataset `41f31c4e-7e43-49cf-b670-cd276227b74f` and upstream resource `56063a99-8a3e-4ff4-912e-5966c0279bad`? Please prioritize earlier editions, including any pre-2017 and pre-2023 coverage, and representative editions from 2023–2026. We need source resource IDs, coverage, observation/publication dates, format, sizes, row counts, checksums and an explicit field contract for odometer versus actual inspection date. Please identify permitted local research, linked analysis, retention and aggregate publication, and send instructions for authorized access. Please do not attach identifiable vehicle rows.

בקשו גם גרסאות מקבילות של מצבת הרכב הפרטי והמסחרי (`053cea08-09bc-40ec-8f7a-156f0677aff3`), היסטוריית בעלות (`bb2355dc-9ec7-4f06-9c3f-3344672171da`), ומרשם רכבים לא פעילים אם קיימים. בקשו לקטלג את 65 רמזי הגרסאות שכבר תועדו, כולל 44 הרמזים המוקדמים ו־21 הרמזים מאפריל 2023 עד אפריל 2026. המספרים הם רמזי קטלוג. זמינות גרסה, התכולה ותנאי השימוש דורשים אישור. [העדויות הקודמות](https://github.com/mmichaelush/MyOto/pull/26)

לפני העברה, יש לקבל בכתב את תנאי הגישה והאוטומציה, הרשאה לקשר רשומות לנתוני מרשם, זמן שמירה ומחיקה, הצפנה וגיבוי, שימוש במחקר, וכללי ייחוס ופרסום. שאלו בנפרד על שימוש מסחרי והפצה מחדש. יש לברר עלויות ומגבלות שימוש גם כאשר הפיילוט המבוקש בחינם. רישיון המקור הממשלתי ותנאי המראה נבדקים בנפרד. [תנאי data.gov.il](https://data.gov.il/he/terms-of-use)

## פיילוט OVER מורשה

1. בחרו יעד מקומי פרטי ומאושר מחוץ לכל worktree והכינו לפחות 512 MiB שטח עבודה פנוי לפענוח. התקינו את התלויות הנעולות מתוך [PR #32](https://github.com/mmichaelush/MyOto/pull/32), בעותק הקוד המבודד שלו.
2. קבלו מהספק את החלק המלא `odometer-2026-10-0005` לתוך קובץ עם סיומת `.partial`. בדקו 16,636,199 בתים, גרסת אובייקט או ETag, ו־SHA-256 כשהספק מסר ערך עצמאי. שמרו את המקור, זמן הרכישה ותנאי ההרשאה באופן פרטי, ואז החליפו לסיומת `.parquet`.
3. הריצו את הפקודות הבאות מעותק #32, והשתמשו ב־`--sha256` אם התקבל גיבוב עצמאי. אל תציגו פלט גולמי או מזהים בענן.

```powershell
python -m pip install --require-hashes -r scripts/archive-audit/requirements.txt
$p = 'D:/approved-local/odometer-2026-10-0005.parquet'
(Get-Item -LiteralPath $p).Length
Get-FileHash -LiteralPath $p -Algorithm SHA256
python scripts/archive-audit/local_audit.py --id odometer-2026-10-0005 --file $p --decode
```

4. השוו 425,494 שורות צפויות למספר שנקרא, ובדקו סכמה, קבוצות שורות, תקינות קריאות, רישום ראשון, ייצור ועלייה לכביש ככל שהשדות קיימים. תעדו אילו שדות חסרים. בררו כיצד החלקים חולקו לפני שתסיקו על הכיסוי של כל הקבוצה. כאשר המפתח והחלוקה לא מתועדים, אין לאמוד מהפיילוט חפיפה, היקף או תועלת של יתר החלקים. המשיכו לפי מפתח וטווח חלקים אם הם מתועדים, או השוו חלק שני ואז את כל הצילום הלוגי.
5. השתמשו בחוזה #32 לקליטת המקור ב־#24 אחרי אישור רכישה ואחסון. השאירו תאריך מדידה ריק ללא ראיה שקושרת אותו לקריאה. חלק בודד נשאר מסומן כצילום חלקי. [חוזה הקליטה](https://github.com/mmichaelush/MyOto/blob/c8e034db36613ebdbc46e7d3a196501d9dd8a7d6/docs/research/parquet-footer-audit.md#minimum-contract-for-24-ingest)

## כל 23 הקבצים

הקישורים, השמות המקומיים, הגדלים והספירות נלקחו מהמניפסט של הספק כפי שנשמר ב־#32. טבלה זו אינה הוכחת נגישות או שלמות תוכן. [המניפסט המלא](https://github.com/mmichaelush/MyOto/blob/c8e034db36613ebdbc46e7d3a196501d9dd8a7d6/scripts/archive-audit/over-objects.json)

| שם מקומי וקישור                                                                                                                                                                           |     בתים | שורות לפי הספק |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------: | -------------: |
| [odometer-2026-10-0001.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_56063a99/full_month=2026-10/part-0001.parquet)          | 19485549 |         500000 |
| [odometer-2026-10-0002.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_56063a99/full_month=2026-10/part-0002.parquet)          | 19486220 |         500000 |
| [odometer-2026-10-0003.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_56063a99/full_month=2026-10/part-0003.parquet)          | 19484804 |         500000 |
| [odometer-2026-10-0004.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_56063a99/full_month=2026-10/part-0004.parquet)          | 19470633 |         500000 |
| [odometer-2026-10-0005.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_56063a99/full_month=2026-10/part-0005.parquet)          | 16636199 |         425494 |
| [fleet-2026-10-0001.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-10/part-0001.parquet) | 27806737 |         500000 |
| [fleet-2026-10-0002.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-10/part-0002.parquet) | 27854667 |         500000 |
| [fleet-2026-10-0003.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-10/part-0003.parquet) | 27842452 |         500000 |
| [fleet-2026-10-0004.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-10/part-0004.parquet) | 27848549 |         500000 |
| [fleet-2026-10-0005.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-10/part-0005.parquet) | 21723425 |         389497 |
| [fleet-2026-11-0001.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-11/part-0001.parquet) | 26007361 |         500000 |
| [fleet-2026-11-0002.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-11/part-0002.parquet) | 10170880 |         180808 |
| [ownership-2026-10-0001.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0001.parquet)         | 13419627 |         500000 |
| [ownership-2026-10-0002.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0002.parquet)         | 13405266 |         500000 |
| [ownership-2026-10-0003.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0003.parquet)         | 13409938 |         500000 |
| [ownership-2026-10-0004.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0004.parquet)         | 13404338 |         500000 |
| [ownership-2026-10-0005.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0005.parquet)         | 13412537 |         500000 |
| [ownership-2026-10-0006.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0006.parquet)         | 13414476 |         500000 |
| [ownership-2026-10-0007.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0007.parquet)         | 13406511 |         500000 |
| [ownership-2026-10-0008.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0008.parquet)         | 13410813 |         500000 |
| [ownership-2026-10-0009.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0009.parquet)         | 13416390 |         500000 |
| [ownership-2026-10-0010.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0010.parquet)         | 13405359 |         500000 |
| [ownership-2026-10-0011.parquet](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_bb2355dc/full_month=2026-10/part-0011.parquet)         |  3937936 |         145566 |
