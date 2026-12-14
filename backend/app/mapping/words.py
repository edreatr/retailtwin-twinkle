"""Words that text reading (OCR) ran together: "GROCERYAISLES" -> "GROCERY AISLES".

A run of letters is split only when it is not a word itself and splits completely into known store words of three
letters or more, so names, brands and anything unfamiliar stay exactly as read.
"""
import re
from functools import lru_cache

# Words that are whole on their own, though they could be split ("storeroom", "checkout"): never split.
WHOLE = {
    "storeroom", "stockroom", "checkout", "checkouts", "backroom", "washroom", "washrooms", "restroom", "restrooms",
    "bathroom", "showroom", "cookware", "homeware", "homewares", "kitchenware", "glassware", "tableware", "footwear",
    "eyewear", "sportswear", "swimwear", "nightwear", "underwear", "outerwear", "menswear", "womenswear", "kidswear",
    "babywear", "skincare", "haircare", "healthcare", "bodycare", "suncare", "petcare", "seafood", "seafoods",
    "takeaway", "takeout", "wholefoods", "storefront", "shopfront", "walkway", "doorway", "loading", "household",
    "housewares", "newspapers", "stationery", "pharmacy", "toiletries", "cosmetics", "fragrance", "fragrances",
    "electronics", "accessories", "groceries", "beverages", "confectionery", "delicatessen", "supermarket",
    "warehouse", "workshop", "pantry", "counter", "counters", "entrance", "entrances",
}

# Store and floor-plan words a zone name is made of.
WORDS = WHOLE | {
    "aisle", "aisles", "grocery", "fresh", "produce", "fruit", "fruits", "veg", "vegetable", "vegetables", "bakery",
    "bread", "breads", "pastry", "cake", "cakes", "deli", "chilled", "frozen", "freezer", "freezers", "dairy", "eggs",
    "meat", "meats", "fish", "poultry", "butcher", "cheese", "wine", "wines", "beer", "spirits", "liquor", "drinks",
    "drink", "snack", "snacks", "sweets", "candy", "chocolate", "coffee", "tea", "juice", "water", "food", "foods",
    "hot", "cold", "ready", "meal", "meals", "organic", "health", "beauty", "personal", "care", "baby", "kids",
    "child", "children", "toys", "toy", "pet", "pets", "home", "house", "garden", "kitchen", "dining", "living",
    "bed", "bedding", "bath", "laundry", "cleaning", "clean", "paper", "office", "staff", "store", "stores", "room",
    "rooms", "stock", "back", "front", "main", "side", "rear", "entry", "exit", "check", "out", "till", "tills",
    "cash", "service", "services", "customer", "customers", "help", "desk", "info", "information", "promo",
    "promotion", "promotions", "seasonal", "season", "sale", "sales", "new", "arrivals", "best", "sellers", "feature",
    "featured", "display", "displays", "gondola", "gondolas", "end", "ends", "shelf", "shelves", "wall", "bay",
    "bays", "island", "islands", "zone", "zones", "area", "areas", "space", "corner", "lounge", "fitting", "changing",
    "trolley", "trolleys", "basket", "baskets", "queue", "lane", "lanes", "self", "express", "collection", "click",
    "collect", "returns", "lift", "lifts", "stairs", "escalator", "toilet", "toilets", "plant", "utility", "storage",
    "men", "mens", "women", "womens", "ladies", "boys", "girls", "unisex", "shoes", "shoe", "bags", "bag", "apparel",
    "clothing", "fashion", "denim", "sports", "sport", "outdoor", "travel", "luggage", "books", "book", "music",
    "games", "gaming", "phones", "phone", "mobile", "computers", "audio", "tech", "appliances", "lighting", "tools",
    "hardware", "paint", "decor", "furniture", "gifts", "gift", "cards", "jewellery", "jewelry", "watches", "makeup",
    "make", "up", "hair", "nails", "spa", "skin", "body", "sun", "fragrance", "prestige", "brand", "brands", "medicine",
    "vitamins", "wellness", "optical", "vision", "photo", "print", "frozen", "ice", "cream", "pizza", "salad",
    "salads", "sushi", "rice", "noodles", "sauces", "spices", "cereal", "cereals", "canned", "tinned", "dry", "goods",
    "general", "merchandise", "world", "asian", "western", "international", "local", "import", "imported", "halal",
    "free", "from", "gluten", "plant", "based", "and", "the", "for", "with", "all", "day", "of", "boh", "foh",
}

_LETTERS = re.compile(r"[^\W\d_]+")


@lru_cache(maxsize=512)
def _split(word: str) -> tuple[str, ...] | None:
    """`word` (lower case) as the fewest known words, each of 3+ letters ("up" and "of" excepted), else None."""
    n = len(word)
    best: list[tuple[str, ...] | None] = [None] * (n + 1)
    best[0] = ()
    for i in range(1, n + 1):
        for j in range(max(0, i - 16), i - 1):
            part = word[j:i]
            prev = best[j]
            if prev is None or part not in WORDS or (len(part) < 3 and part not in ("up", "of")):
                continue
            if best[i] is None or len(prev) + 1 < len(best[i]):
                best[i] = prev + (part,)
    return best[n]


def split_run_together(text: str) -> str:
    """Spaces put back between store words OCR ran together, keeping each part's case ("FRESHPRODUCE" -> "FRESH
    PRODUCE", "Groceryaisles" -> "Grocery aisles"). Anything not made wholly of known words is left as read."""
    def fix(m: re.Match) -> str:
        run = m[0]
        low = run.lower()
        if len(run) < 6 or low in WORDS:
            return run
        parts = _split(low)
        if not parts or len(parts) < 2:
            return run
        out, k = [], 0
        for p in parts:
            out.append(run[k:k + len(p)])
            k += len(p)
        return " ".join(out)

    return _LETTERS.sub(fix, text)
