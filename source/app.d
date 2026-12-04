/**
 * Command line of the content engine:
 *
 *   musee check   validate the content and the images, report every problem
 *   musee build   check, then generate the website files
 *
 * Every expected error is printed as a readable message and the program exits
 * with code 1; no stack trace is ever shown.
 */
module app;

import std.algorithm : count;
import std.conv : ConvException;
import std.file : exists;
import std.format : format;
import std.getopt : getopt, GetOptException;
import std.stdio : stderr, stdout;

import errors;
import generate;
import loader;
import model;
import validate;

enum usage = `Usage: dub run -- <command> [options]

Commands:
  check    validate content/museum.json and the images, report every problem
  build    check, then write site/data.js, site/salles/*.html and site/sitemap.xml

Options:
  --content=FILE   content file   (default: content/museum.json)
  --images=DIR     image folder   (default: images)
  --out=DIR        output folder  (default: site)`;

/// Where to read and write, relative to the project root.
struct Options
{
    string content = "content/museum.json";
    string images = "images";
    string output = "site";
}

alias Print = void delegate(string line) @safe;

int main(string[] args) @safe
{
    // Writing a line to the console is the only operation Phobos does not mark @safe here
    return run(args, (string line) @trusted { stdout.writeln(line); },
        (string line) @trusted { stderr.writeln(line); });
}

/// The whole program, with its output passed in so the tests can capture it.
int run(string[] args, Print print, Print printError) @safe
{
    Options options;
    try
        getopt(args, "content", &options.content, "images", &options.images, "out", &options.output);
    catch (GetOptException e)
        return fail(printError, e.msg ~ "\n\n" ~ usage);
    catch (ConvException e)
        return fail(printError, e.msg ~ "\n\n" ~ usage);

    if (args.length != 2)
        return fail(printError, usage);

    try
    {
        switch (args[1])
        {
        case "check":
            const museum = checkedMuseum(options);
            print(format!"%s: OK (%d pictures, %d chapters, %d inventions, %d images)"(options.content,
                museum.pictures.length, museum.chapters.length,
                museum.pictures.count!(p => !p.invention.isNull), museum.pictures.length * imageWidths.length));
            return 0;

        case "build":
            const museum = checkedMuseum(options);
            foreach (path; writeSite(museum, options.output))
                print("wrote " ~ path);
            return 0;

        default:
            return fail(printError, format!"unknown command \"%s\"\n\n%s"(args[1], usage));
        }
    }
    catch (ValidationException e)
    {
        printError(format!"error: %s: %s:"(options.content, e.msg));
        foreach (problem; e.problems)
            printError("  - " ~ problem);
        return 1;
    }
    catch (MuseeException e)
        return fail(printError, e.msg);
    catch (Exception e)     // a bug of ours: still a message, not a stack trace
        return fail(printError, "unexpected error: " ~ e.msg);
}

/// Loads the content and checks every rule; throws on the first failing step.
Museum checkedMuseum(const ref Options options) @safe
{
    auto museum = loadMuseum(options.content);
    validate.validate(museum, options.images, (path) => exists(path));
    return museum;
}

private int fail(Print printError, string message) @safe
{
    printError("error: " ~ message);
    return 1;
}

unittest
{
    import std.algorithm : canFind, startsWith;
    import std.array : join;
    import std.file : remove, tempDir, write;
    import std.path : buildPath;

    string[] output, errorsSeen;
    int runWith(string[] args...)
    {
        output = errorsSeen = null;
        return run(["musee"] ~ args, (line) { output ~= line; }, (line) { errorsSeen ~= line; });
    }

    assert(runWith() == 1 && errorsSeen.join.canFind("Usage"));
    assert(runWith("deploy") == 1 && errorsSeen[0].startsWith(`error: unknown command "deploy"`));
    assert(runWith("check", "--colour=red") == 1 && errorsSeen[0].canFind("Unrecognized option"));

    // A missing file and malformed JSON give one readable line and exit code 1
    assert(runWith("check", "--content=nowhere.json") == 1);
    assert(errorsSeen == ["error: nowhere.json: file not found"]);

    const broken = buildPath(tempDir, "musee-app-test.json");
    write(broken, `{ "title": "MUSÉE 2046", `);
    scope (exit) remove(broken);
    assert(runWith("check", "--content=" ~ broken) == 1);
    assert(errorsSeen.length == 1 && errorsSeen[0].canFind("malformed JSON"));
}
