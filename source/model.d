/**
 * The museum's data model and its fixed rules.
 *
 * The constants describe the museum itself (8 rooms of 5 years from 2006 to
 * 2046, 29 pictures, 3 image sizes); the compile-time checks make sure they
 * stay consistent with each other.
 */
module model;

import std.algorithm : canFind, filter;
import std.array : array;
import std.format : format;
import std.typecons : Nullable;

@safe:

enum int firstYear = 2006;
enum int lastYear = 2046;
enum int roomCount = 8;
enum int yearsPerRoom = 5;
enum int pictureCount = 29;
enum int chapterCount = roomCount + 1;           // the arrival + the 8 rooms
enum int arrivalPictures = 2;                    // pictures 1-2 lead to the museum, no invention
static immutable int[] imageWidths = [512, 1024, 2048];

static assert(roomCount * yearsPerRoom == lastYear - firstYear,
    "8 rooms of 5 years must span exactly 2006-2046");
static assert(pictureCount - arrivalPictures >= roomCount, "every room needs at least one picture");
static assert(imageWidths[0] == 512, "the next-picture card shows the 512 px image");

/// Pill shown next to the chapter label.
enum Badge
{
    none,       /// the arrival
    archive,    /// rooms 1-4: "ARCHIVE RÉELLE"
    future,     /// rooms 5-8: "SOUVENIR DU FUTUR"
}

/// Region of a picture where the water ripples (fractions of the picture).
struct Water
{
    double top;
    double halfWidth;
    double widen;
}

/// The invention standing in a picture, with its bronze year plaque.
struct Invention
{
    int year;
    string name;
    string explanation;
}

/// One of the 29 photographs of the dive.
struct Picture
{
    int number;
    string name;
    string description;             /// French, used as image alt text
    Nullable!Water water;
    Nullable!Invention invention;
}

/// The arrival (index 0) or one of the 8 rooms.
struct Chapter
{
    string label;
    string[2] headline;
    int firstPicture;
    int lastPicture;
    string accent;
    Badge badge;
    Nullable!(int[2]) years;        /// first and last year; null for the arrival

    bool contains(int number) const pure nothrow @nogc
    {
        return number >= firstPicture && number <= lastPicture;
    }
}

/// The whole museum, as read from content/museum.json.
struct Museum
{
    string title;
    string subtitle;
    string siteUrl;
    int startYear;
    int endYear;
    string welcomeName;
    string welcomeText;
    Chapter[] chapters;
    Picture[] pictures;
}

/// Years covered by a room: room 1 is 2006-2010 ... room 8 is 2041-2046.
int[2] roomYears(int room) pure nothrow @nogc
in (room >= 1 && room <= roomCount, "room number out of range")
out (span; span[0] >= firstYear && span[1] <= lastYear && span[0] < span[1])
{
    const start = firstYear + yearsPerRoom * (room - 1);
    const end = room == roomCount ? lastYear : start + yearsPerRoom - 1;
    return [start, end];
}

/// File name of a picture at a given width, e.g. "08-2048.webp".
string imageFile(int number, int width) pure
in (number >= 1 && number <= pictureCount, "picture number out of range")
in (imageWidths.canFind(width), "unknown image width")
{
    return format!"%02d-%d.webp"(number, width);
}

/// File name of a room's text page, e.g. "salle-03.html".
string roomPage(int room) pure
in (room >= 1 && room <= roomCount, "room number out of range")
{
    return format!"salle-%02d.html"(room);
}

/// Index of the chapter holding a picture, or -1 when no chapter does.
ptrdiff_t chapterOf(const ref Museum museum, int number) pure nothrow @nogc
{
    foreach (i, ref chapter; museum.chapters)
        if (chapter.contains(number))
            return cast(ptrdiff_t) i;
    return -1;
}

/// Pictures shown in a chapter, in the order of the dive.
const(Picture)[] picturesOf(const ref Museum museum, const ref Chapter chapter) pure
{
    return museum.pictures.filter!(p => chapter.contains(p.number)).array;
}

@system unittest    // catching AssertError (contract failures) is @system
{
    import core.exception : AssertError;
    import std.exception : assertThrown;

    assert(roomYears(1) == [2006, 2010]);
    assert(roomYears(2) == [2011, 2015]);
    assert(roomYears(8) == [2041, 2046]);
    assertThrown!AssertError(roomYears(0));     // the contract rejects bad rooms
    assertThrown!AssertError(roomYears(9));

    assert(imageFile(8, 2048) == "08-2048.webp");
    assert(imageFile(29, 512) == "29-512.webp");
    assertThrown!AssertError(imageFile(30, 512));
    assertThrown!AssertError(imageFile(1, 800));
    assertThrown!AssertError(imageFile(1, 4096));    // not shipped

    assert(roomPage(3) == "salle-03.html");
}

unittest
{
    Museum museum;
    museum.chapters = [Chapter("00", ["a", "b"], 1, 2), Chapter("01", ["c", "d"], 3, 4)];
    foreach (n; 1 .. 5)
        museum.pictures ~= Picture(n, "p");

    assert(chapterOf(museum, 1) == 0);
    assert(chapterOf(museum, 4) == 1);
    assert(chapterOf(museum, 7) == -1);
    assert(picturesOf(museum, museum.chapters[1]).length == 2);
    assert(picturesOf(museum, museum.chapters[1])[0].number == 3);
}
