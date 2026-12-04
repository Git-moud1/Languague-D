/**
 * Exception types of the content engine.
 *
 * Every failure the user can cause (bad file, bad JSON, invalid content,
 * unwritable output) is reported with one of these, so `app.d` can print a
 * readable message and exit with code 1 instead of showing a stack trace.
 */
module errors;

import std.exception : basicExceptionCtors;
import std.format : format;

@safe:

/// Base class of every expected error of the program.
class MuseeException : Exception
{
    mixin basicExceptionCtors;
}

/// The content file cannot be read, is not valid JSON or has wrong types.
class ContentException : MuseeException
{
    mixin basicExceptionCtors;
}

/// The content was read but breaks one or more rules of the museum.
class ValidationException : MuseeException
{
    /// Every problem found, one precise message each.
    immutable string[] problems;

    this(immutable string[] problems, string file = __FILE__, size_t line = __LINE__) pure
    in (problems.length > 0, "a validation error needs at least one problem")
    {
        this.problems = problems;
        super(format!"%d problem(s) found in the content"(problems.length), file, line);
    }
}

/// The generated files could not be written.
class GenerateException : MuseeException
{
    mixin basicExceptionCtors;
}

unittest
{
    import std.exception : assertThrown, collectException;

    auto e = collectException!ContentException(
        () { throw new ContentException("museum.json: malformed JSON"); }());
    assert(e !is null && e.msg == "museum.json: malformed JSON");

    // Every error of the program can be caught as a MuseeException
    MuseeException base = new ValidationException(["picture 3: missing"]);
    auto v = cast(ValidationException) base;
    assert(v !is null && v.problems == ["picture 3: missing"]);
    assert(v.msg == "1 problem(s) found in the content");
}
