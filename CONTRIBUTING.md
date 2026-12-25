# Preparing a change

The project does not currently seek external code contributions. Problem reports are useful when they can be reproduced with synthetic data.

**Most useful is a voyage data recorder that cannot be read yet.** Open an issue with the maker, the model, the names of the exported files and a few lines with made-up values in the same layout. Issues are public, so leave out the recording, the ship, the IMO number and positions. Equally useful is a surveyor or investigator who says where the report did not answer a question.

The repository is available under the [Apache License 2.0](LICENSE).

## Review boundaries

- Keep documentation under `docs/`, worked scripts under `examples/` and the scripts for published recordings under `validation/`. Use the root README as the entry point. Resolve links relative to the current document.
- Preserve `core/` as a complete snapshot. A scientific change needs a separate review, an explanation of the behavioural change and comparisons against the original expectations.
- Describe changed units, accepted inputs, time semantics or wire fields explicitly. Follow the [contract versioning rules](core/contracts/README.md).
- Keep generated exports, personal declarations, conversations, incident data and source archives outside the tree. Use only the supplied synthetic material for demonstrations. Checks on ship recordings cite published, openly licensed sources and store totals, never the recordings.

## Local review checklist

1. Explain the question, expected observation and limits of the interpretation.
2. Run the [reproduction checks](docs/REPRODUCTION.md) from a clean copy and record the runtime versions.
3. Confirm that the example output agrees with the text and that all relative links resolve.
4. Record the origin of any proposed new material and any AI assistance. Flag unknown permissions for separate review.

## Development disclosure

Development involved ChatGPT, OpenAI Codex and Claude for coding assistance. Codex assisted with modularisation, packaging and this documentation. The 0.9.23 repeat search, map coverage, their tests and the related text were written with Claude. Tool use is documented at project level. The available history does not establish which tool contributed to every line. The repository includes synthetic fixtures and frozen regression expectations. The field checks and their scripts were also written with Claude. Third-party datasets are cited but not included.
