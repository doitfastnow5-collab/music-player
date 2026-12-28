import { normalize } from '../core/util.js';

/**
 * Albums that the artists themselves (or, for the Hidabroot collections, the site that released them) give away.
 * The songs are not copied here: only names, the official page, and Bandcamp's own player where there is one.
 */
const ALBUMS = [
  { artist: 'הדג נחש', title: 'הופעה חיה עם תזמורת המהפכה', page: 'https://hadagnahash.bandcamp.com/album/hadag-nahash-the-revolution-orchestra-live-free-download', embed: 2339691333, how: 'email',
    songs: ['אני מאמין', 'בסלון של סלומון', 'לא מספיק/לא מוותר/לא פראיירים', 'אין לי אף אחד (עם אפרת אשכנזי)', 'מספרים', 'הכאפה המצלצלת', 'Little Man', 'מערבולות של חול', 'שיר נחמה', 'רציתי שתדע', 'גבי ודבי (היפ-הופ ציוני)'] },
  { artist: "לוקץ'", title: 'גל גדות', page: 'https://lukach.bandcamp.com/album/--5', embed: 1989556585, how: 'zero',
    songs: ['גיא לרר', 'שתה את התה', "מותק אנ'לא משלם", 'גריש', 'לא מספיק מתוק', 'סטלה מאן', "לוקץ' בחור משונה (עם מיכאל סוויסה)", 'כלבה (עם מיכאל סוויסה)', 'ליאת אחירון', 'בריש בריש בראש', 'ממתק', 'מתושלח', "מה נשמע ביצ' 2 (עם נצ'י נצ', רביד פלוטניק)"] },
  { artist: "לוקץ' וטל טירנגל", title: 'מיסטר לוקא ודוקטור טל', page: 'https://lukach.bandcamp.com/album/--6', embed: 3271782497, how: 'zero',
    songs: ['בולבול ממוצע', 'איפה את?', "סתום ת'פה (עם מיכאל סוויסה)", 'בנות', 'דוקטור טל', 'אחי הקטן', 'מכונת זמן (עם אורי שוחט)', 'זה הקיץ (עם הילה חלואני)', 'חתולאב (עם שקל)', 'ז"ל טירנגל (עם הילה חלואני)', 'הראפ שלי'] },
  { artist: 'כוח אדם', title: 'כוח אדם', page: 'https://koach-adam.bandcamp.com/album/-', embed: 2195935101, how: 'email', songs: ['בין הקירות', 'את לא יודעת כמה', 'ידיים מזהב', 'גוף'] },
  { artist: 'שי ערב', title: 'שי ערב', page: 'https://paradoxindiemusic.bandcamp.com/album/--2', embed: 1550201126, how: 'zero', songs: ['בשקט', 'למטה', 'חבלים וסולמות', 'עוד מעט', 'פעם', 'כמו סערה', 'חמש וחצי', 'לפעמים', 'בסוף'] },
  { artist: "איצקוביץ' ובניו", title: '249', page: 'https://itsko.bandcamp.com/album/249', embed: 177745543, how: 'zero',
    songs: ['טיבט', 'לא מתאים', '(לא) מספיק טוב', 'הילד שמשמאלי', 'אמא שלך', 'מטפיזיקה', 'תור הזהב', 'פנתרים', 'תפוז', 'היום הכי חם בשנה', 'ציצי'] },
  { artist: 'אופק רם', title: 'היי', page: 'https://ofekram.bandcamp.com/album/-', embed: 697273173, how: 'zero', songs: ['זה לא משנה עכשיו', 'משהו בי'] },
  { artist: 'הידברות', title: 'שיר געגוע לכאן', page: 'https://www.hidabroot.org/article/156793', how: 'page',
    songs: [['דוד ד\'אור וחברים', 'פתח לבך'], ['דניאל זמיר ואביתר בנאי', 'שיר געגוע לכאן'], ['אודי דוידי', 'ראו באורי'], ['ישי ריבו', 'דרכך'], ['שולי רנד', 'העקידה'], ['יונתן רזאל', 'כאייל תערוג'], ['אהרון רזאל', 'בקיבוץ גלויות יש פקקים'], ['טל שגב ויובל בנאי', 'אגו אאוט'], ['גד אלבז', 'פותח את ידיך'], ['אוהד מושקוביץ', 'מדוע'], ['צמד ילד', 'מודה אני'], ['אבי בניון', 'השלום בפתח'], ['גדי פיינגולד', 'לך אלי תשוקתי'], ['מידד טסה ורז חדד', 'תחזור'], ['שלמה כהן', 'אנא אמצאך'], ['גיא ורועי זוארץ', 'א-ל נורא עלילה'], ['רועי ידיד', 'הללויה'], ['אודי דוידי', 'היום הרת עולם'], ['אורן צור', 'קדוש'], ['עוזיה צדוק', 'כוכב מאיר'], ['עידו פורטל', 'אור בחושך'], ['דוד ד\'אור ותומר הדדי', 'לא גבה ליבי'], ['יצחק מאיר וצבי זלבסקי', 'ליבי ובשרי'], ['ינון טייב', 'עושה שלום'], ['מתי שריקי', 'אור חדש'], ['דוד ד\'אור', 'שירת הזמיר']] },
  { artist: 'הידברות', title: 'תכתוב לאל מכתב', page: 'https://www.hidabroot.org/article/78642', how: 'page',
    songs: [['עמיר בניון', 'תכתוב לאל מכתב'], ['שולי רנד', 'שיר השירים'], ['טל שגב ויונתן רזאל', 'אין ייאוש'], ['רועי ידיד', 'קרבת אלוהים'], ['אודי דוידי', 'הזמן עכשיו'], ['אורן צור', 'דברים שלא רואים'], ['ישי ריבו', 'תוכו רצוף אהבה'], ['יהושע לימוני', 'סיכוי לאהבה'], ['אהרון רזאל', 'עשרה אנשים'], ['אבי בניון', 'לפרוץ את החומות'], ['גד אלבז ופרחי ירושלים', 'זה היום'], ['גיא ורועי זוארץ', 'אחות קטנה'], ['עמיר בניון', 'בראשית'], ['שי דיבו-כהן', 'משהו גדול'], ['בועז מעודה', 'מה המהות'], ['דודי לוי', 'שיפקחו העיניים'], ['חיים ישראל', 'סיפור חיי'], ['אהוד ושחר אריאל', 'המבדיל'], ['רן שריד', 'רפא-לה'], ['ארז לב-ארי', 'אתה תקום'], ['גבריאל חסון', 'סיר נפוח'], ['גולן אזולאי', 'להיות נורמאלי'], ['יובל סלע ואלברט עמר', 'ירושלים']] },
  { artist: 'הידברות', title: 'אור החיים', page: 'https://www.hidabroot.org/article/213131', how: 'page',
    songs: [['אביתר בנאי', 'קול דודי דופק'], ['רמי קליינשטיין', 'אלי אתה ואודך'], ['ישי ריבו', 'אור החיים'], ['אדיר בכר', 'בן אדם'], ['נעם מיכאל ובניה ברבי', 'אם זה דולק'], ['אורן צור ונדב בכר', 'כחומר ביד היוצר'], ['גולן אזולאי', 'יש לי את הניגון'], ['יגל הרוש', 'ידידי רועי'], ['דוד ד\'אור', 'שינויים'], ['יפתח דקל', 'עומק האהבה'], ['אודי דוידי', 'שמע קולנו'], ['יוסי נטיב', 'רוח של שקט'], ['יהורם גאון', 'אדרבא'], ['יצחק מאיר ויונתן רזאל', 'ריבון העולמים'], ['ברוך לוין ויונתן רזאל', 'קום התהלך'], ['אהרון ודוד סיטבון', 'אחכה לו'], ['ארז לב ארי', 'הרכן ראש'], ['אודי דוידי', 'קראתי'], ['ירמיהו ואנסמבל אדלר', 'ניגון המהלכים'], ['שלמה כ"ץ', 'ישמח מלך']] },
  { artist: 'The Moose', title: 'The Moose Covers the Best of Tame Impala', page: 'https://themoose.bandcamp.com/album/the-moose-covers-the-best-of-tame-impala', embed: 2495417004, how: 'zero',
    songs: ['Half Full Glass of Wine', 'Expectation', "I Don't Really Mind", 'Lucidity', 'Endors Toi', 'Music to Walk Home By', 'Sestri Levante', 'Mind Mischief (Jam)', 'Feels Like We Only Go Backwards', 'Eventually', 'Disciples', "Tomorrow's Dust", "That's All for Everyone", 'Nothing That Has Happened So Far Has Been Anything We Could Control', 'Expectation (cont.)'] },
];

export const albums = ALBUMS.map((a, i) => ({ ...a, id: `pick:${i}`, songs: a.songs.map((s) => (Array.isArray(s) ? { artist: s[0], title: s[1] } : { artist: a.artist, title: s })) }));
const INDEX = albums.flatMap((album) => album.songs.map((s, i) => ({ id: `${album.id}:${i}`, ...s, album, key: normalize(`${s.title} ${s.artist} ${album.artist} ${album.title}`) })));

export function searchPicks(query) {
  const words = normalize(query).split(' ').filter(Boolean);
  return words.length ? INDEX.filter((s) => words.every((w) => s.key.includes(w))) : [];
}
