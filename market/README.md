# market/

Staging copy of the catalog entry for the community plugin list.

`Yuyuano__dsh-auto-review-ask-user-context.yml` is exactly the file to submit to
[`awesome-dsh-plugin/awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) as
`data/plugins/Yuyuano__dsh-auto-review-ask-user-context.yml` — that repository is what the `dshmarket`
plugin and <https://awesome-dsh-plugin.com/> read, so the submission is one YAML file and nothing else.

Keep this copy identical to the submitted file. The rules (one file per plugin, fixed `category` set,
single-line `description.en`, no comments, no `npm:` key, repository at least one day old, `dsh-plugin`
topic) and the npm side are documented in [../PUBLISHING.md](../PUBLISHING.md).

Do not add this directory to the npm package: `package.json` `files` intentionally excludes it, so the
published bundle carries only the runtime files and user-facing docs.
