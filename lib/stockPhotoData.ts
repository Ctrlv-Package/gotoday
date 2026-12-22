// Stock-photo topic data: the photo a photo-less event gets, by topic.
// Split out of lib/stockPhotos.ts (2026-10-20, #5): this file is DATA (topics,
// search phrases, and the tag patterns a photo's own tags must match). The
// selection logic stays in lib/stockPhotos.ts. Before adding topics or rules
// here, read docs/photos.md - the stopping rule for photo tuning.
export type Topic={key:string;re:RegExp;q:string;must:RegExp};
const MUST:Record<string,string>={"kidshalloween":"^(?=.*(child|kid|girl|boy|toddler|little))(?=.*(halloween|costume|witch|pumpkin))","halloweenparty":"halloween|costume|party|witch","fallfestival":"autumn|fall|festival|pumpkin|harvest","kidschristmas":"^(?=.*(child|kid|girl|boy|toddler|little))(?=.*(christmas|santa|xmas))","holidaylights":"light|christmas|xmas|illumin","kidscooking":"^(?=.*(child|kid|girl|boy|little))(?=.*(cook|kitchen|bak|chef))","winetasting":"wine|glass|vineyard","dayofdead":"skull|calavera|dead|catrina|altar","diwali":"diwali|diya|lamp|rangoli","shooting":"target|bullseye|archery|arrow","discussion":"conversation|coffee|talk|discussion|friends|group|cafe","library":"library|books|bookshelf|bookcase|reading","workshop":"class|workshop|seminar|meeting|group|education|students|learning|discussion","kidsmusic":"^(?=.*(child|kid|toddler|little|baby|preschool|kindergarten))(?=.*(music|instrument|drum|xylophone|sing|guitar|piano|ukulele))","kidsdance":"^(?=.*(child|kid|toddler|little|baby|preschool|kindergarten))(?=.*(danc|ballet))","kidsart":"^(?=.*(child|kid|toddler|little|baby|preschool|kindergarten))(?=.*(paint|draw|art|craft|color))","kidstheater":"^(?=.*(child|kid|toddler|little|baby|preschool|kindergarten))(?=.*(theater|theatre|stage|perform|costume|puppet))","kidsyoga":"^(?=.*(child|kid|toddler|little|preschool|kindergarten))(?=.*(yoga|meditat|stretch|lotus|pose))","kidssports":"^(?=.*(child|kid|toddler|little|baby|preschool|kindergarten))(?=.*(sport|ball|soccer|play|run))","kidsgames":"^(?!.*monopoly)(?=.*(child|kid|toddler|little|baby|preschool|kindergarten))(?=.*(game|puzzle|dice|cards|chess))","halloween": "halloween|pumpkin|jack-o|costume|spooky|witch|skull", "pumpkin": "pumpkin", "oktoberfest": "beer|oktoberfest|pretzel|bavaria", "christmas": "christmas|xmas|santa", "easter": "easter", "fireworks": "firework", "parade": "parade|carnival|procession|marching", "storytime": "^(?=.*(book|reading|story|read))(?=.*(child|kid|girl|boy|toddler|family|mother|father))", "baby": "baby|toddler|infant", "reading": "book|reading|library|literature", "chess": "chess", "cardgames": "^(?!.*(poker|casino|gambl|chips|money))(?=.*(card|cards))", "games": "^(?!.*(chess|monopoly|billiard|pool))(?=.*(board game|game|dice|playing cards|puzzle|bingo|domino))", "videogames": "video game|gaming|controller|console|gamer", "lego": "lego", "stem": "science|experiment|laboratory|chemistry|robot|microscope|test tube", "tech": "computer|laptop", "farmersmarket": "market|vegetable|produce|farmers", "market": "market|stall|bazaar|flea", "train": "train|railway|locomotive|railroad|steam engine", "knitting": "knit|yarn|wool|crochet|sewing|quilt|thread|needle", "crafts": "craft|handmade|diy|origami|scissors|glue|paper", "painting": "paint|brush|canvas|watercolor|easel|drawing", "artfair": "gallery|exhibition|painting|artwork", "photography": "camera|photograph", "garden": "garden|plant|seedling|flower|pot|sprout", "nature": "nature|forest|trail|bird|wildlife|swamp|everglades|wetland|heron", "beach": "beach|ocean|sand|coast|shore", "boat": "kayak|boat|canoe|paddl|sail", "food": "food|eating|street food|festival|barbecue|grill|meal", "blockparty": "party|crowd|street|festival|concert|celebration", "concert": "concert|music|band|guitar|singer|stage|musician|piano|orchestra", "dance": "danc|ballet", "theater": "theater|theatre|stage|curtain|performance|audience", "movie": "movie|cinema|film|popcorn|projector", "yoga": "yoga|meditation", "fitness": "marathon|jogging|runner|fitness|workout|exercise", "soccer": "soccer|football", "basketball": "basketball", "baseball": "baseball|softball", "tennis": "tennis|pickleball|racket", "swim": "swim|pool", "golf": "golf", "sports": "sport|ball|team|athlet|playing field", "pets": "dog|puppy", "animals": "animal|goat|horse|pony|farm|zoo|sheep|rabbit|alpaca", "cars": "car|automobile|vintage|classic|vehicle|oldtimer", "history": "historic|history|museum|monument|architecture|ancient", "culture": "culture|festival|tradition|folk|costume|dance|carnival", "health": "doctor|medical|health|stethoscope|nurse", "seniors": "senior|elderly|old|grandparent|retire", "teens": "teen|teenager|friends|young|youth|students|adolescent", "career": "business|meeting|office|work|presentation|workshop|conference", "civic": "city|government|council|hall|meeting", "language": "conversation|talk|class|students|language|learning|teacher", "sensory": "child|toy|play|sensory|kid", "festival": "festival|fair|crowd|carnival|ferris|fairground|celebration", "kids": "child|kid|children|playground", "music": "music|concert|guitar|musician", "arts": "art|paint|craft", "community": "people|community|volunteer|group|together|team|neighbors"};
export const NEVER=/protest|demonstrat|politic|rally|election|vote|lgbt|pride|solidarity|strike|war\b|army|military|gun|weapon|religio|church|mosque|covid|corona|virus|mask|nude|bikini|cigarette|smoking|clown|doll\b|dolls\b|creepy|horror|scary|zombie|mouse|rat\b|syringe|injection|darts?\b|dartboard|portrait|faces?\b|close-?up|headshot|selfie|poverty|poor\b|slum|orphan|refugee|homeless|hunger|hungry|beggar|charity|sad\b|crying|tears|third world|developing|child labou?r|malnutrition|street child|despair|lonely|loneliness|alone\b|serious\b|thoughtful|pensive|worried|fear\b/i;
// Photos removed by hand (Pixabay ids): the tag filter can't see them — Pixabay's tags don't carry the
// portrait/face words the filter looks for — but the picture itself is one the rules mean to exclude.
// 2771936: close-up portrait of a young girl reading a dictionary (was the Family Fun Day card photo).
export const REJECTED_PHOTO_IDS=new Set([2771936]);
const T=(key:string,re:RegExp,q:string):Topic=>({key,re,q,must:new RegExp(MUST[key]||key,"i")});
export const TOPICS:Topic[]=[
 T("storytime",/\b(story ?time|storytime|lapsit|lap sit|cuentos|bedtime stories|(?<!wags (&|and) )tales)\b/i,"child reading book"),
 T("baby",/\b(bab(y|ies)|toddler|infant|little ones|tots)\b/i,"toddler playing toys"),
 T("halloween",/\b(halloween|trick[- ]or[- ]treat|trunk[- ]or[- ]treat|boo bash|spooky|haunted|ghost\w*|ghoul\w*|monster bash|costume|bump in the night|scary|zombie|witch\w*)\b/i,"halloween pumpkins decoration"),
 T("pumpkin",/\b(pumpkin|harvest|hay ?ride|corn maze|fall festival|fall fest)\b/i,"pumpkin patch autumn"),
 T("oktoberfest",/\b(oktoberfest|beer fest|brew fest|beer garden)\b/i,"oktoberfest beer festival"),
 T("christmas",/\b(christmas|holiday lights|tree lighting|santa|winter wonderland|menorah|hanukkah|kwanzaa)\b/i,"christmas lights festive"),
 T("easter",/\b(easter|egg hunt)\b/i,"easter egg hunt"),
 T("fireworks",/\b(fireworks|fourth of july|july 4|independence day|new year'?s eve)\b/i,"fireworks night sky"),
 T("parade",/\bparade\b/i,"street parade celebration"),
 T("reading",/\b(book club|reading buddies|book discussion|author talk|author visit|poetry|writers?|writing group|book sale)\b/i,"books reading library"),
 T("chess",/\b(chess)\b/i,"chess board game"),
 T("cardgames",/\b(pok[eé]mon|trading cards?|yu-?gi-?oh|magic: the gathering|tcg|card games?|uno)\b/i,"kids playing cards table"),
 T("games",/\b(game night|game time|game day|games? club|board games?|bingo|trivia|mahjong|dungeons|card games?|scrabble|puzzle|tabletop|juegos de mesa|dominoes?|domino)\b/i,"board games friends table"),
 T("videogames",/\b(video games?|gaming|esports|minecraft|nintendo|switch)\b/i,"video game controller"),
 T("lego",/\b(lego|duplo|building blocks)\b/i,"lego bricks colorful"),
 T("stem",/\b(stem|steam|science|robot\w*|bots?|beakers?|coding|code club|engineer\w*|experiment|3d print\w*|3d model\w*|maker\w*|lab\b|chemistry|physics|veterinar\w*)\b/i,"science experiment kids"),
 T("tech",/\b(computer\w*|tech help|technology|internet|smartphone|ipad|digital|ai\b|cyber|excel|microsoft|audio|video editing|logic pro|garageband|bandlab|songwriting|podcast\w*|photoshop|canva|after effects|premiere pro|video production|green screen|tinkercad|3d design|keyboard skills|online safety|be safe online)\b/i,"laptop computer class"),
 T("farmersmarket",/\b(farmers'? market|green market|greenmarket|produce|farm stand)\b/i,"farmers market produce"),
 T("market",/\b(market|bazaar|flea|vendors?|pop[- ]up shop|craft fair|swap meet|yard sale|garage sale|makers market)\b/i,"outdoor market stalls shoppers"),
 T("train",/\b(train rides?|mini train|trolley|railroad|choo)\b/i,"miniature train ride"),
 T("knitting",/\b(knit\w*|crochet|stitch\w*|sewing|quilt\w*|yarn|embroider\w*)\b/i,"knitting yarn needles"),
 T("crafts",/\b(crafts?|craft\w*|diy|make and take|ornament|beading|jewelry making|scrapbook\w*|slime|tie[- ]dye|nails?|origami|sewing|fabric|tote bag|pottery|pinch[- ]pots?|ceramics?|clay(?! court))\b/i,"arts and crafts table"),
 T("painting",/\b(paint\w*|watercolor|drawing|draw|sketch\w*|canvas|art class|art workshop|art club)\b/i,"painting class easel"),
 T("artfair",/\b(art fair|art festival|art walk|artwalk|art show|art market|artisan|gallery|exhibit\w*|museum)\b/i,"art gallery exhibition visitors"),
 T("photography",/\b(photo\w*|camera)\b/i,"photography camera"),
 T("garden",/\b(garden\w*|plant\w*|seed\w*|cutting swap|master gardeners|orchid|botanical|horticulture|composting)\b/i,"gardening plants pots"),
 T("food",/\b(food truck\w*|taste of|tasting|tasty|food fest\w*|bbq|barbecue|chili|cook\w*|culinary|chef|brunch|wine|dinner|baking|bake|spaghetti|pancake\w*|recipe\w*|fresh food|healthy eating|nutrition)\b/i,"street food festival people"),
 T("blockparty",/\b(block party|street party|street fest\w*|sunday funday|nobe)\b/i,"street festival crowd music"),
 T("concert",/\b(concert|live music|band|jazz|orchestra|symphony|choir|chorus|singer|songwriter|acoustic|music in the park|dj|piano|guitar|recital|gershwin|opera)\b/i,"live music concert outdoor"),
 T("dance",/\b(dance\w*|danc\w*|ballet|salsa|zumba|hip hop|line dancing|ballroom|tango|bachata)\b/i,"dance performance"),
 T("theater",/\b(theat(er|re)|musical|(?<!(&|and)\s)play\b(?!\s*(&|and)\s|\s*(group|time|date|dough))|jr\.?|stage|improv|comedy|stand-?up|puppet\w*|magic show|magician|circus|into the woods)\b/i,"theater stage performance"),
 T("movie",/\b(movie\w*|film\w*|cinema|screening|anime|manga|star wars|marvel|comic\w*|cosplay)\b/i,"outdoor movie night"),
 T("nature",/\b(nature|wildlife|bird\w*|butterfl\w*|hike|hiking|trail|eco|environment\w*|conservation|preserve|wetland\w*|manatee|turtle)\b/i,"nature trail florida"),
 T("beach",/\b(beach|ocean|sea turtle|snorkel\w*|surf\w*|cleanup|clean[- ]up)\b/i,"florida beach"),
 T("boat",/\b(boat\w*|kayak\w*|paddle\w*|canoe|sail\w*|fishing|marina)\b/i,"kayak paddle water"),
 T("yoga",/\b(yoga|meditation|mindful\w*|tai chi|pilates|stretch\w*|wellness|relax\w*|self-?care)\b/i,"yoga class outdoors"),
 T("fitness",/\b(fitness|workout|boot ?camp|aerobics|exercise|cycling|spin|walking club|5k|10k|fun run|run\b|race|marathon|triathlon)\b/i,"group fitness running people"),
 T("soccer",/\b(soccer|futbol|football clinic)\b/i,"kids soccer"),
 T("basketball",/\b(basketball|hoops)\b/i,"basketball court"),
 T("baseball",/\b(baseball|softball|t-?ball)\b/i,"baseball field"),
 T("tennis",/\b(tennis|pickleball|racquet)\b/i,"pickleball tennis court"),
 T("swim",/\b(swim\w*|pool|aquatic\w*|water safety)\b/i,"swimming pool"),
 T("shooting",/\b(pistol|rifle|shooting|target range|gun club|skeet|trap shoot\w*|sporting clays|archery|marksman\w*)\b/i,"shooting target bullseye"),
 T("golf",/\b(golf|mini golf|putt)\b/i,"golf course"),
 T("sports",/\b(sports?|athletic\w*|tournament|league|camp|football|panthers|dolphins|hurricanes|game day)\b/i,"kids sports outdoors"),
 T("pets",/\b(dogs?|pets?|puppy|pupp\w*|cat adoption|adoption event|bark|paw|k9|canine)\b/i,"happy dog park"),
 T("animals",/\b(zoo|farm animals|petting|pony|horse\w*|animal\w*|reptile)\b/i,"petting zoo animals"),
 T("cars",/\b(car show|cars and coffee|auto show|classic cars?|truck show)\b/i,"classic car show"),
 T("discussion",/\b(coffee (with|and)|conversation|hot topics|socrates|discussion group|let's talk|talk (with|about)|chat\b|meet the (mayor|chief|commissioner)|coffee hour|tea time)\b/i,"friends conversation coffee table"),
 T("history",/\b(history|historic\w*|heritage|tour|museum talk|lecture|veterans?|memorial)\b/i,"historic building museum"),
 T("culture",/\b(hispanic|latin\w*|cultura|caribbean|haitian|black history|asian|diwali|lunar new year|heritage month|cultural)\b/i,"cultural festival dancers"),
 T("health",/\b(blood drive|vaccin\w*|screening|medicare|medicaid|cpr|first aid|health fair|(health|medical|free|mobile|wellness|flu|vaccination) clinic|doctor|nurse|dental|diabetes|blood pressure)\b/i,"doctor checkup health"),
 T("seniors",/\b(seniors?|older adults|55\+|60\+|aarp)\b/i,"senior citizens friends smiling together"),
 T("teens",/\b(teens?|tween\w*|youth|young adults?)\b/i,"teenagers friends"),
 T("career",/\b(career|job fair|resume|interview|business|entrepreneur\w*|networking|small business|financial|money|tax\w*)\b/i,"business workshop"),
 // Civic proceedings (a city RFP conference, a council meeting): a city-hall
 // photo once the library has one; until then the card borrows a meeting
 // photo through NEXT (civic → career) — a meeting is this event's picture.
 T("civic",/\b(rfp|request for proposal|pre[- ]proposal|city council|town council|commission\w* meeting|public hearing|town hall|budget hearing|bid opening)\b/i,"city hall council meeting"),
 T("language",/\b(english|esl|esol|spanish class|language|conversation club|citizenship)\b/i,"language class conversation"),
 T("sensory",/\b(sensory|autism|special needs|calm|quiet hour)\b/i,"children sensory play"),
 T("festival",/\b(festival|fest|fair|carnival|celebration|jubilee|fiesta|fun ?day|family (fun|day|night)|funfest|fun fest)\b/i,"festival fairground crowd"),
 T("kids",/\b(kids?|children|family|families)\b/i,"kids playing park"),
 T("music",/\bmusic\b/i,"live music"),
 T("arts",/\barts?\b/i,"art class colorful"),
 // Kid versions, chosen when the event is for children (see kidVersion); never matched from text directly.
 T("kidsmusic",/$^/,"children playing musical instruments"),
 T("kidsdance",/$^/,"children dance class"),
 T("kidsart",/$^/,"children painting"),
 T("kidstheater",/$^/,"children puppet theater"),
 T("kidsyoga",/$^/,"kids yoga"),
 T("kidssports",/$^/,"children playing sports outdoors"),
 T("kidsgames",/$^/,"children playing board game"),
 // Fallbacks with a sense of place: an unmatched library program gets a library photo; an adult class or series a class photo.
 T("library",/$^/,"public library interior bright"),
 T("workshop",/\b(workshop|seminar|lecture|class|course|series|training|support group|info(rmation)? session)\b/i,"adult education class small group"),
 // Chosen by the AI reader only (lib/photoTopic): more specific seasonal and audience versions.
 // Three of them name their subject in the title, so they match from text too: a /$^/ here
 // meant the keyword rules could never pick them — and named() in stockPicture uses the
 // same regex, so even the AI reader's correct "dayofdead" decision was thrown away and
 // "Day of the Dead" fell through to its venue ("Esplanade Park" → nature). The kid
 // versions stay AI-only: their audience can't be read from the title alone.
 T("kidshalloween",/$^/,"kids halloween costume trick or treat"),
 T("halloweenparty",/$^/,"halloween costume party friends"),
 T("fallfestival",/$^/,"autumn festival family pumpkins"),
 T("kidschristmas",/$^/,"kids decorating christmas tree"),
 T("holidaylights",/$^/,"christmas lights display night"),
 T("kidscooking",/$^/,"children cooking kitchen"),
 T("winetasting",/\bwine tasting\b/i,"wine tasting glasses"),
 T("dayofdead",/\b(day of the dead|d[ií]a de (los )?muertos)\b/i,"day of the dead calavera"),
 T("diwali",/\bdiwali\b/i,"diwali lamps diya"),
 T("community",/./,"community event people"),
];
// Only very specific subjects are taken from a description ("pumpkin", "chess"); a passing "exercise your right to vote"
// or "stories set in the Star Wars universe" must not pick the photo.
