/**
 * Reads content/museum.json into a `Museum`.
 *
 * This module only checks the *shape* of the file: valid JSON, required
 * fields present, right types. Every mistake becomes a `ContentException`
 * whose message names the exact place, e.g.
 * `pictures[16].invention.year: expected an integer, found a string`.
 * The museum's rules (counts, years, colours...) are checked by `validate`.
 */
module loader;

import std.conv : ConvException, to;
import std.exception : enforce;
import std.file : exists, FileException, isFile, readText;
import std.format : format;
import std.json : JSONException, JSONType, JSONValue, parseJSON;
import std.utf : UTFException;

import errors;
import model;

@safe:

/// Reads and parses the content file.
Museum loadMuseum(string path)
{
    enforce!ContentException(exists(path) && isFile(path), format!"%s: file not found"(path));
    string text;
    try
        text = readText(path);
    catch (FileException e)
        throw new ContentException(format!"%s: cannot read the file (%s)"(path, e.msg));
    catch (UTFException e)
        throw new ContentException(format!"%s: the file is not valid UTF-8"(path));
    return parseMuseum(text, path);
}

/// Parses the text of a content file; `source` is only used in messages.
Museum parseMuseum(string text, string source = "museum.json")
{
    JSONValue root;
    try
        root = parseJSON(text);
    catch (JSONException e)
        throw new ContentException(format!"%s: malformed JSON (%s)"(source, e.msg));

    const top = Node(root, source);
    top.expect(JSONType.object, "an object");

    Museum museum;
    museum.title = top["title"].text;
    museum.subtitle = top["subtitle"].text;
    museum.siteUrl = top["siteUrl"].text;
    museum.startYear = top["firstYear"].integer;
    museum.endYear = top["lastYear"].integer;
    museum.welcomeName = top["welcome"]["name"].text;
    museum.welcomeText = top["welcome"]["text"].text;

    foreach (node; top["chapters"].items)
        museum.chapters ~= readChapter(node);
    foreach (node; top["pictures"].items)
        museum.pictures ~= readPicture(node);
    return museum;
}

private Chapter readChapter(const Node node)
{
    Chapter chapter;
    chapter.label = node["label"].text;
    chapter.headline = node["headline"].pair!string;
    const range = node["pictures"].pair!int;
    chapter.firstPicture = range[0];
    chapter.lastPicture = range[1];
    chapter.accent = node["accent"].text;
    chapter.badge = node["badge"].badge;
    if (node.has("years"))
        chapter.years = node["years"].pair!int;
    return chapter;
}

private Picture readPicture(const Node node)
{
    Picture picture;
    picture.number = node["number"].integer;
    picture.name = node["name"].text;
    picture.description = node["description"].text;
    if (node.has("water"))
    {
        const water = node["water"];
        picture.water = Water(water["top"].number, water["halfWidth"].number, water["widen"].number);
    }
    if (node.has("invention"))
    {
        const invention = node["invention"];
        picture.invention = Invention(invention["year"].integer, invention["name"].text,
            invention["explanation"].text);
    }
    return picture;
}

/// A JSON value together with its path in the file, for precise messages.
private struct Node
{
    const JSONValue value;
    string path;

    void expect(JSONType type, string what) const
    {
        enforce!ContentException(value.type == type,
            format!"%s: expected %s, found %s"(path, what, describe(value)));
    }

    /// True when the object has the key with a non-null value.
    bool has(string key) const
    {
        expect(JSONType.object, "an object");
        auto found = key in value;
        return found !is null && found.type != JSONType.null_;
    }

    Node opIndex(string key) const
    {
        enforce!ContentException(has(key), format!"%s: missing field \"%s\""(path, key));
        return Node(value[key], path ~ "." ~ key);
    }

    Node[] items() const
    {
        expect(JSONType.array, "an array");
        Node[] nodes;
        foreach (i, item; value.arrayNoRef)
            nodes ~= Node(item, format!"%s[%d]"(path, i));
        return nodes;
    }

    string text() const
    {
        expect(JSONType.string, "a string");
        return value.str;
    }

    int integer() const
    {
        enforce!ContentException(value.type == JSONType.integer || value.type == JSONType.uinteger,
            format!"%s: expected an integer, found %s"(path, describe(value)));
        try
            return value.type == JSONType.integer ? value.integer.to!int : value.uinteger.to!int;
        catch (ConvException)
            throw new ContentException(format!"%s: the number %s is too large"(path, value.toString));
    }

    double number() const
    {
        switch (value.type)
        {
        case JSONType.integer: return value.integer;
        case JSONType.uinteger: return value.uinteger;
        case JSONType.float_: return value.floating;
        default:
            throw new ContentException(format!"%s: expected a number, found %s"(path, describe(value)));
        }
    }

    /// An array of exactly two values, e.g. `[6, 8]` or `["Le Monde", "dans la Poche"]`.
    T[2] pair(T)() const
    {
        const nodes = items;
        enforce!ContentException(nodes.length == 2,
            format!"%s: expected 2 values, found %d"(path, nodes.length));
        static if (is(T == int))
            return [nodes[0].integer, nodes[1].integer];
        else
            return [nodes[0].text, nodes[1].text];
    }

    Badge badge() const
    {
        try
            return text.to!Badge;
        catch (ConvException)
            throw new ContentException(
                format!"%s: unknown badge \"%s\" (expected none, archive or future)"(path, value.str));
    }
}

/// "a string", "an array"... with the value itself for short scalars.
private string describe(const JSONValue value)
{
    final switch (value.type)
    {
    case JSONType.null_: return "null";
    case JSONType.string: return format!"a string (%s)"(value.toString);
    case JSONType.integer:
    case JSONType.uinteger: return format!"an integer (%s)"(value.toString);
    case JSONType.float_: return format!"a decimal number (%s)"(value.toString);
    case JSONType.true_:
    case JSONType.false_: return format!"a boolean (%s)"(value.toString);
    case JSONType.array: return "an array";
    case JSONType.object: return "an object";
    }
}

version (unittest)
{
    import std.algorithm : canFind;
    import std.exception : collectExceptionMsg;

    /// A minimal valid file: 1 chapter, 2 pictures (one with an invention).
    enum sample = `{
      "title": "T", "subtitle": "S", "siteUrl": "https://x.test", "firstYear": 2006, "lastYear": 2046,
      "welcome": { "name": "Bienvenue", "text": "Plongez." },
      "chapters": [ { "label": "00", "headline": ["a", "b"], "pictures": [1, 2], "accent": "#ffffff",
                      "badge": "archive", "years": [2006, 2010] } ],
      "pictures": [
        { "number": 1, "name": "La Mer", "description": "La mer", "water": { "top": 0.5, "halfWidth": 1, "widen": 0 } },
        { "number": 2, "name": "Salle", "description": "Une salle",
          "invention": { "year": 2007, "name": "Le smartphone", "explanation": "Un écran." } } ] }`;

    string errorFor(string text)
    {
        return collectExceptionMsg!ContentException(parseMuseum(text, "test.json"));
    }
}

unittest
{
    const museum = parseMuseum(sample);
    assert(museum.welcomeName == "Bienvenue");
    assert(museum.chapters.length == 1 && museum.chapters[0].badge == Badge.archive);
    assert(museum.chapters[0].years.get == [2006, 2010]);
    assert(museum.pictures.length == 2);
    assert(museum.pictures[0].water.get.halfWidth == 1.0);   // an integer is accepted as a number
    assert(museum.pictures[0].invention.isNull);
    assert(museum.pictures[1].invention.get.explanation == "Un écran.");
}

unittest
{
    import std.array : replace;

    // Malformed JSON is reported with the file name, not as a stack trace
    assert(errorFor(`{ "title": `).canFind("test.json: malformed JSON"));
    assert(errorFor(`[1, 2]`) == "test.json: expected an object, found an array");

    // Wrong types and missing fields name the exact place
    assert(errorFor(sample.replace(`"year": 2007`, `"year": "2007"`))
        == `test.json.pictures[1].invention.year: expected an integer, found a string ("2007")`);
    assert(errorFor(sample.replace(`"title": "T", `, ``)) == `test.json: missing field "title"`);
    assert(errorFor(sample.replace(`["a", "b"]`, `["a"]`))
        == "test.json.chapters[0].headline: expected 2 values, found 1");
    assert(errorFor(sample.replace(`"archive"`, `"museum"`)).canFind(`unknown badge "museum"`));
    assert(errorFor(sample.replace(`"top": 0.5`, `"top": true`)).canFind("expected a number, found a boolean"));
    assert(errorFor(sample.replace(`"number": 1,`, `"number": 99999999999,`)).canFind("too large"));
}

unittest
{
    assert(collectExceptionMsg!ContentException(loadMuseum("does/not/exist.json"))
        == "does/not/exist.json: file not found");
}
