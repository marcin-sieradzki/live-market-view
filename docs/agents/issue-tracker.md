# Issue tracker: GitHub

This repo's work is tracked in this repository's GitHub Issues, through the `gh` CLI, which finds the repository from the clone. The `to-spec`, `to-tickets`, `implement-spec` and `code-review` skills read and write issues as this page says.

## Operations

Where `gh` isn't available, such as in a cloud session, do the same operations with the GitHub MCP tools (`issue_read`, `issue_write`, `sub_issue_write`, `add_issue_comment`).

- **Create**: `gh issue create --title "..." --body-file -`, with the body in a heredoc.
- **Read**: `gh issue view <n> --json number,title,body,labels,comments`. A bare `#<n>` may be a PR, since issues and PRs share numbers: fall back to `gh pr view <n>`.
- **List**: `gh issue list --state open --json number,title,labels`, with `--label` and `--state` filters as needed.
- **Sub-issue**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`, with the child's database id as in **Blocking** below.
- **Comment**: `gh issue comment <n> --body-file -`.
- **Labels**: `gh issue edit <n> --add-label "..."` / `--remove-label "..."`. Create a label the repository lacks with `gh label create <name>` before its first use, or `gh issue create --label` fails.
- **Close**: `gh issue close <n> --comment "..."`.

## Specs and tickets

A spec from `to-spec` is a GitHub issue. `to-tickets` slices it into tickets, each a sub-issue of the spec, blocked through GitHub's native issue dependencies (see **Blocking** below). Where a native edge couldn't be added, the ticket's body lists its blockers under `## Blocked by`, and names its spec under `## Parent`; read both kinds of edge. Specs and tickets go up unlabelled: the repo has no triage labels. A ticket closes through a PR whose body says `Closes #<n>`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read** above.

## Blocking

GitHub's native issue dependencies. Add an edge with `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric database id (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, not the `#number`). A ticket is unblocked when every blocker is closed; the **frontier** is the spec's open sub-issues with no open blocker.
