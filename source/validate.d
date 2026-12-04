/**
 * Checks the museum's rules on content that `loader` has already read.
 *
 * Every rule adds precise, human-readable problems to a list instead of
 * stopping at the first one, so a single `check` run shows everything that
 * must be fixed. `validate` throws a `ValidationException` with that list.
 */
module validate;

import std.algorithm : all, canFind, count, filter, map, sort, startsWith, uniq;
import std.array : array;
import std.ascii : isHexDigit;
import std.conv : to;
import std.format : format;
import std.path : buildPath;
import std.range : iota;
import std.string : strip;
import std.utf : byCodeUnit;

import errors;
import model;

@safe:

/// Tells whether a file exists; replaced by a fake in the unit tests.
alias FileExists = bool delegate(string path) @safe;

/// Throws a `ValidationException` listing every broken rule.
void validate(const ref Museum museum, string imageDir, FileExists fileExists)
{
    const problems = contentProblems(museum) ~ imageProblems(museum, imageDir, fileExists);
    if (problems.length > 0)
        throw new ValidationException(problems.idup);
}

/// Every broken content rule, in reading order (empty when the content is valid).
string[] contentProblems(const ref Museum museum) pure
out (problems; problems.all!(p => p.length > 0))
{
    string[] problems;
    problems ~= checkGeneral(museum);
    problems ~= checkPictureNumbers(museum);
    problems ~= checkChapters(museum);
    problems ~= checkPictures(museum);
    return problems;
}

/// Every image file missing among the 4 sizes of every picture.
string[] imageProblems(const ref Museum museum, string imageDir, FileExists fileExists)
{
    string[] problems;
    foreach (picture; museum.pictures.filter!(p => p.number >= 1 && p.number <= pictureCount))
        foreach (width; imageWidths)
        {
            const path = buildPath(imageDir, imageFile(picture.number, width));
            if (!fileExists(path))
                problems ~= format!"picture %d: image %s is missing"(picture.number, path);
        }
    return problems;
}

private string[] checkGeneral(const ref Museum museum) pure
{
    string[] problems;
    if (museum.startYear != firstYear)
        problems ~= format!"firstYear is %d, expected %d"(museum.startYear, firstYear);
    if (museum.endYear != lastYear)
        problems ~= format!"lastYear is %d, expected %d"(museum.endYear, lastYear);
    if (museum.title.strip.length == 0)
        problems ~= "title is empty";
    if (!museum.siteUrl.startsWith("https://"))
        problems ~= format!"siteUrl \"%s\" must start with https://"(museum.siteUrl);
    if (museum.welcomeName.strip.length == 0 || museum.welcomeText.strip.length == 0)
        problems ~= "welcome name and text must not be empty";
    return problems;
}

/// Exactly 33 pictures, numbered 1 to 33, listed in that order.
private string[] checkPictureNumbers(const ref Museum museum) pure
{
    string[] problems;
    const numbers = museum.pictures.map!(p => p.number).array;

    if (numbers.length != pictureCount)
        problems ~= format!"expected %d pictures, found %d"(pictureCount, numbers.length);
    foreach (number; numbers.filter!(n => n < 1 || n > pictureCount))
        problems ~= format!"picture %d: number out of range 1-%d"(number, pictureCount);
    foreach (number; iota(1, pictureCount + 1).filter!(n => !numbers.canFind(n)))
        problems ~= format!"picture %d is missing"(number);
    foreach (number; numbers.dup.sort.uniq.filter!(n => numbers.count(n) > 1))
        problems ~= format!"picture %d appears %d times"(number, numbers.count(number));

    // Only worth checking once every number is present exactly once
    if (problems.length == 0)
        foreach (position, number; numbers)
            if (number != position + 1)
            {
                problems ~= format!"picture %d is listed at position %d: pictures must be in order 1-%d"(
                    number, position + 1, pictureCount);
                break;
            }
    return problems;
}

/// 9 chapters whose picture ranges follow each other and cover 1-33.
private string[] checkChapters(const ref Museum museum) pure
{
    string[] problems;
    const chapters = museum.chapters;
    if (chapters.length != chapterCount)
        problems ~= format!"expected %d chapters (the arrival and %d rooms), found %d"(
            chapterCount, roomCount, chapters.length);

    int expectedFirst = 1;
    foreach (index, chapter; chapters)
    {
        const name = chapterName(index, chapter);
        const first = chapter.firstPicture, last = chapter.lastPicture;

        if (first > last)
            problems ~= format!"%s: first picture %d is after last picture %d"(name, first, last);
        if (first > expectedFirst)
            problems ~= format!"pictures %d-%d belong to no chapter (gap before %s)"(
                expectedFirst, first - 1, name);
        else if (first < expectedFirst)
            problems ~= format!"%s: pictures %d-%d overlap the previous chapter"(
                name, first, expectedFirst - 1);
        expectedFirst = last + 1;

        if (chapter.label.strip.length == 0)
            problems ~= format!"%s: label is empty"(name);
        foreach (line; chapter.headline[].filter!(l => l.strip.length == 0))
            problems ~= format!"%s: headline line is empty"(name);
        if (!isHexColour(chapter.accent))
            problems ~= format!"%s: accent \"%s\" is not a #rrggbb colour"(name, chapter.accent);

        if (index == 0)
        {
            if (first != 1 || last != arrivalPictures)
                problems ~= format!"%s: must hold pictures 1-%d, found %d-%d"(name, arrivalPictures, first, last);
            if (!chapter.years.isNull)
                problems ~= format!"%s: the arrival has no years"(name);
        }
        else if (index <= roomCount)
        {
            const expected = roomYears(index.to!int);
            if (chapter.years.isNull)
                problems ~= format!"%s: years are missing, expected %d-%d"(name, expected[0], expected[1]);
            else if (chapter.years.get != expected)
                problems ~= format!"%s: years %d-%d, expected %d-%d"(
                    name, chapter.years.get[0], chapter.years.get[1], expected[0], expected[1]);
        }
    }
    if (chapters.length > 0 && expectedFirst <= pictureCount)
        problems ~= format!"pictures %d-%d belong to no chapter"(expectedFirst, pictureCount);
    else if (chapters.length > 0 && expectedFirst > pictureCount + 1)
        problems ~= format!"%s: ends at picture %d, after the last picture %d"(
            chapterName(chapters.length - 1, chapters[$ - 1]), expectedFirst - 1, pictureCount);
    return problems;
}

/// Texts, inventions and years of every picture.
private string[] checkPictures(const ref Museum museum) pure
{
    string[] problems;
    int previousYear = firstYear;
    foreach (picture; museum.pictures)
    {
        const n = picture.number;
        if (picture.name.strip.length == 0)
            problems ~= format!"picture %d: name is empty"(n);
        if (picture.description.strip.length == 0)
            problems ~= format!"picture %d: description is empty (it is the image's alt text)"(n);

        if (n <= arrivalPictures)
        {
            if (!picture.invention.isNull)
                problems ~= format!"picture %d: arrival pictures 1-%d have no invention"(n, arrivalPictures);
            continue;
        }
        if (picture.invention.isNull)
        {
            problems ~= format!"picture %d: invention is missing"(n);
            continue;
        }

        const invention = picture.invention.get;
        if (invention.name.strip.length == 0)
            problems ~= format!"picture %d: invention name is empty"(n);
        if (invention.explanation.strip.length == 0)
            problems ~= format!"picture %d: invention explanation is empty"(n);

        const year = invention.year;
        if (year < firstYear || year > lastYear)
            problems ~= format!"picture %d: year %d is outside %d-%d"(n, year, firstYear, lastYear);
        else
        {
            const room = chapterOf(museum, n);
            if (room >= 1 && room <= roomCount)
            {
                const span = roomYears(room.to!int);
                if (year < span[0] || year > span[1])
                    problems ~= format!"picture %d: year %d is outside room %02d (%d-%d)"(
                        n, year, room, span[0], span[1]);
            }
        }
        if (year < previousYear)
            problems ~= format!"picture %d: year %d is before previous year %d"(n, year, previousYear);
        // An impossible year (already reported) must not make every following year "too early"
        if (year >= firstYear && year <= lastYear)
            previousYear = year;
    }
    return problems;
}

/// True for colours written `#rrggbb`.
bool isHexColour(string text) pure nothrow @nogc
{
    return text.length == 7 && text[0] == '#' && text[1 .. $].byCodeUnit.all!isHexDigit;
}

private string chapterName(size_t index, const ref Chapter chapter) pure
{
    return index == 0 ? "chapter 00 (arrival)" : format!"chapter %02d (room %d)"(index, index);
}

version (unittest)
{
    import std.exception : collectException;
    import std.typecons : nullable;

    /// A museum that follows every rule.
    Museum validMuseum() pure
    {
        Museum museum = { title: "MUSÉE 2046", siteUrl: "https://musee.test", startYear: firstYear, endYear: lastYear,
            welcomeName: "Bienvenue", welcomeText: "Plongez." };
        museum.chapters ~= Chapter("00 · L'Arrivée", ["Plonger dans", "le Temps"], 1, arrivalPictures, "#ffffff");
        const perRoom = (pictureCount - arrivalPictures) / roomCount;        // 3, the last room takes the rest
        foreach (room; 1 .. roomCount + 1)
        {
            const first = arrivalPictures + 1 + (room - 1) * perRoom;
            const last = room == roomCount ? pictureCount : first + perRoom - 1;
            museum.chapters ~= Chapter(format!"%02d"(room), ["A", "B"], first, last, "#7cc4ff",
                Badge.archive, nullable(roomYears(room)));
        }
        foreach (n; 1 .. pictureCount + 1)
        {
            auto picture = Picture(n, "Nom", "Description");
            const room = chapterOf(museum, n);
            if (n > arrivalPictures)
                picture.invention = Invention(roomYears(room.to!int)[0], "Invention", "Explication.");
            museum.pictures ~= picture;
        }
        return museum;
    }
}

unittest
{
    auto museum = validMuseum();
    assert(contentProblems(museum) == []);

    // A year that goes back in time, with the exact expected message
    museum.pictures[16].invention.get.year = 2021;
    museum.pictures[17].invention.get.year = 2019;
    assert(contentProblems(museum).canFind("picture 18: year 2019 is before previous year 2021"));
}

unittest
{
    auto museum = validMuseum();
    museum.pictures[10].invention.get.year = 2050;
    museum.pictures[11].invention.get.year = 2026;
    const problems = contentProblems(museum);
    assert(problems.canFind("picture 11: year 2050 is outside 2006-2046"));
    assert(!problems.canFind!(p => p.startsWith("picture 12: year 2026 is before")));   // no cascade
    assert(problems.canFind!(p => p.startsWith("picture 12: year 2026 is outside room")));
}

unittest
{
    auto museum = validMuseum();
    museum.pictures = museum.pictures[0 .. 16] ~ museum.pictures[17 .. $];    // drop picture 17
    museum.pictures[3].number = 5;                                          // duplicate 5, lose 4
    const problems = contentProblems(museum);
    assert(problems.canFind(format!"expected %d pictures, found %d"(pictureCount, pictureCount - 1)));
    assert(problems.canFind("picture 17 is missing"));
    assert(problems.canFind("picture 4 is missing"));
    assert(problems.canFind("picture 5 appears 2 times"));
}

unittest
{
    auto museum = validMuseum();
    museum.pictures[1].invention = Invention(2006, "x", "y");       // arrival picture with an invention
    museum.pictures[20].invention.get.explanation = "  ";
    museum.pictures[21].invention.nullify();
    museum.pictures[0].description = "";
    const problems = contentProblems(museum);
    assert(problems.canFind("picture 2: arrival pictures 1-2 have no invention"));
    assert(problems.canFind("picture 21: invention explanation is empty"));
    assert(problems.canFind("picture 22: invention is missing"));
    assert(problems.canFind("picture 1: description is empty (it is the image's alt text)"));
}

unittest
{
    auto museum = validMuseum();
    museum.chapters[2].firstPicture -= 1;       // overlaps room 1
    museum.chapters[5].lastPicture -= 1;        // leaves a gap before room 6
    museum.chapters[3].accent = "#12345g";
    museum.chapters[4].years = [2021, 2026];
    const problems = contentProblems(museum);
    const overlap = museum.chapters[2].firstPicture, gap = museum.chapters[5].lastPicture + 1;
    assert(problems.canFind(format!"chapter 02 (room 2): pictures %d-%d overlap the previous chapter"(overlap, overlap)));
    assert(problems.canFind(format!"pictures %d-%d belong to no chapter (gap before chapter 06 (room 6))"(gap, gap)));
    assert(problems.canFind(`chapter 03 (room 3): accent "#12345g" is not a #rrggbb colour`));
    assert(problems.canFind("chapter 04 (room 4): years 2021-2026, expected 2021-2025"));

    museum.chapters = museum.chapters[0 .. 8];
    assert(contentProblems(museum).canFind("expected 9 chapters (the arrival and 8 rooms), found 8"));
}

unittest
{
    assert(isHexColour("#ffc65c") && isHexColour("#FFC65C"));
    assert(!isHexColour("ffc65c") && !isHexColour("#ffc65") && !isHexColour("#ffc65cc") && !isHexColour(""));
}

unittest
{
    auto museum = validMuseum();
    bool exceptOne(string path) @safe { return path != buildPath("img", "12-2048.webp"); }
    assert(imageProblems(museum, "img", &exceptOne) == ["picture 12: image " ~ buildPath("img", "12-2048.webp") ~ " is missing"]);

    auto e = collectException!ValidationException(validate(museum, "img", &exceptOne));
    assert(e !is null && e.problems.length == 1);

    bool everyFile(string) @safe { return true; }
    validate(museum, "img", &everyFile);             // a valid museum does not throw
}
