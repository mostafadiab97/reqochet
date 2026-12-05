# Arabic glossary (the terms reqochet uses)

One idea = one Arabic term, everywhere in `src/shared/text-ar.ts`. Taken from the texts as they are (5 Nov 2026);
the Arabic reviewer proposes additions or corrections, the builder updates this list with the texts.

| English | Arabic | Note |
| --- | --- | --- |
| item | عنصر (عناصر) | any entry: heading, requirement, test |
| requirement | متطلب (متطلبات) | |
| parent / child (item) | أصل / عنصر فرعي (عناصر فرعية) | فرع stays Git's branch |
| link | رابط (روابط) | |
| suspect (link) | مشكوك فيه | the linked item changed since the link was confirmed |
| field | حقل (حقول) | |
| type | نوع (أنواع) | item type / link type |
| heading (item type) | عنوان قسم | not عنوان alone (that is an item's title) |
| title | عنوان | an item's title |
| required field | حقل مطلوب | S-05 |
| incomplete | غير مكتمل | a required field is empty |
| document | مستند (مستندات) | a folder under requirements/ (S-10) |
| loose files | ملفات منفردة | item files directly in requirements/ |
| Filters | التصفية | the toolbar button |
| rename | إعادة تسمية | |
| discard | إهمال | |
| baseline | خط أساس (خطوط أساس) | a named, fixed version (Git tag `baseline/<name>`) |
| history (of commits) | السجلّ | |
| read-only | للقراءة فقط | |
| version (of the requirements, a commit or baseline) | نسخة | 0.19.0; the Versions button = النسخ المحفوظة |
| app version / release (reqochet 0.19.0) | إصدار | |
| copy (of a file) | نسخة مكررة / نسخة احتياطية | a copied item file / a safety copy before an update |
| Back to now | العودة إلى الآن | leaves an old version shown in the table |
| Compare with now | المقارنة بالحالي | |
| traceability | التتبّع | 0.20.0 |
| coverage / coverage rule / coverage gap | التغطية / قاعدة تغطية / ثغرة تغطية (ثغرات) | |
| matrix | المصفوفة | |
| impact | الأثر | |
| rule sentence | «كل X … ما لا يقل عن N من نوع Y» | avoids a singular noun after a number; names isolated (user-defined) |
| repository | مستودع (مستودعات) | |
| branch | فرع (فروع) | |
| commit (noun / verb) | إيداع (إيداعات) | |
| push | دفع | |
| pull | سحب | never جلب (that is fetch) — AR-05 |
| changes | تغييرات | |
| siblings (items) | العناصر المجاورة | AR-04 |
| Git tag | علامة Git | the field "Tags" stays الوسوم (AR-06); 0.19.0: no longer علامة إصدار, because إصدار is an app release |
| defect (item type) | خلل | AR-12 |
| import / export | استيراد / تصدير | |
| reqochet, Git, GitHub, Excel, ReqIF, Markdown | stay in Latin letters | with a right-to-left mark before the sentence when it starts with them |

## Document export (0.25.0)

| English | Arabic | Note |
| --- | --- | --- |
| template (Word) | قالب | |
| traceability table | جدول تتبّع | |
| contents (of a document) | المحتويات / جدول المحتويات | |
| working copy | نسخة العمل | |
| revision history | سجل المراجعات | not السجلّ (that is the Git history) |
| title page | صفحة العنوان | |
| heading (Word style) | عنوان قسم | عنوان alone is an item's title |

## Saved views and writing help (0.28.0)

| English | Arabic | Note |
| --- | --- | --- |
| view (saved view) | عرض (العروض المحفوظة) | |
| filter | مرشّح (المرشحات) | |
| starting text (template) | النص الابتدائي | |
| writing hints | تلميحات الكتابة | |
| sentence pattern | نمط | EARS: عند / ما دامت / إذا حدثت / في حال توفّر |
| plain file (data self-test comparison) | ملف عادي | written without reqochet's checks |
| antivirus | مضاد الفيروسات | |
