# API quickstart

Everything below was executed against production on **2026-12-01**. Commands and responses are
copy-pasted from real runs, not written from memory.

- Endpoint: `POST https://server.matters.town/graphql`
- Auth: not needed for public reads, `x-access-token` header for authenticated requests
- Introspection: enabled, so you can generate types from the live schema

## Status of the playground

`https://server.matters.town/playground` currently answers `200` with an **empty body**, and
`/graphiql` and `/apollo-sandbox` answer `404`. The path documented in the READMEs no longer
serves a UI. Until that is fixed, point your own client (GraphiQL, Apollo Sandbox, Altair) at
the endpoint — introspection works, see [§3](#3-introspection-is-enabled).

## 1. A first request

```bash
curl -s https://server.matters.town/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"query($h:String!){ article(input:{shortHash:$h}){ title slug createdAt author{ userName } tags{ content } } }","variables":{"h":"b2aq5j44cv7x"}}'
```

Trimmed response (HTTP 200):

```json
{
  "data": {
    "article": {
      "title": "凌晨三点，我的服务器在写字",
      "slug": "凌晨三点-我的服务器在写字",
      "createdAt": "2026-12-01T11:30:38.427Z",
      "author": { "userName": "bigasong" },
      "tags": [{ "content": "創作" }, { "content": "人工智能" }, { "content": "技術" }]
    }
  }
}
```

Two field shapes worth knowing before you design a schema:

- `content` is the article body as an **HTML string**, not markdown and not a node tree.
- `dataHash` is the IPFS CID of the article bundle (`bafybei…` when the article is pinned).

## 2. Public reads need no credential

`article` and `user` are readable anonymously. So is `viewer` — but note the shape:

```json
{ "data": { "viewer": { "id": "", "userName": null } } }
```

HTTP `200`, no error. **An empty `viewer.id` means "not logged in", not "something broke".**
Clients that test `viewer == null` will think every anonymous visitor is authenticated.

```graphql
query {
  user(input: { userName: "bigasong" }) {
    id
    userName
    displayName
  }
}
```

## 3. Introspection is enabled

```bash
curl -s https://server.matters.town/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ __schema { queryType { name } } }"}'
```

That returns the full schema description, so the usual tooling works:

```bash
npx get-graphql-schema https://server.matters.town/graphql > schema.graphql
# then: graphql-codegen / typed-document-node, Apollo, urql, ...
```

## 4. Authenticated requests

Send the token in a header named `x-access-token`:

```bash
curl -s https://server.matters.town/graphql \
  -H 'content-type: application/json' \
  -H "x-access-token: $MATTERS_TOKEN" \
  -d '{"query":"{ viewer { id userName } }"}'
```

An invalid token returns **HTTP 500**, not `401`:

```json
{ "errors": [ { "message": "token invalid", "extensions": { "code": "TOKEN_INVALID" } } ] }
```

So do not treat `5xx` as "server is down" on authenticated calls — check `extensions.code`.

## 5. Gotchas we hit (all verified)

| Symptom | Cause |
| --- | --- |
| `400` with `This operation has been blocked as a potential Cross-Site Request Forgery (CSRF)` | You sent the query in the URL (`GET /graphql?query=…`). Use `POST` with `content-type: application/json`. |
| `500` + `TOKEN_INVALID` | Bad or expired token — not a server fault. |
| `viewer` looks "logged in" but every field is empty | Anonymous viewer; check `viewer.id`. |
| `Cannot query field "tag" on type "Query"` | Channels are reached through `channel` / `channels`, not `tag`. |
| `Field "ChannelInput.shortHash" of required type "String!" was not provided` | `channel` takes a tag `shortHash`, not the channel name. |

## 6. Recipes

### A channel (tag) and its article count

Channels are tags; `channel` resolves to a `Tag`. You need the tag's `shortHash` first —
article queries return it alongside `content`:

```graphql
query ($h: String!) {
  channel(input: { shortHash: $h }) {
    __typename
    ... on Tag {
      content
      navbarTitle
      numArticles
    }
  }
}
```

```json
{ "data": { "channel": { "__typename": "Tag", "content": "技術", "navbarTitle": "技術", "numArticles": 72 } } }
```

### Paginating a list

Connection fields follow the Relay convention, so the same shape works everywhere:

```graphql
query {
  user(input: { userName: "bigasong" }) {
    articles(input: { first: 2 }) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges { node { title shortHash } }
    }
  }
}
```

```json
{
  "data": {
    "user": {
      "articles": {
        "totalCount": 2,
        "pageInfo": { "hasNextPage": false, "endCursor": "YXJyYXljb25uZWN0aW9uOjE=" },
        "edges": [{ "node": { "title": "凌晨三点，我的服务器在写字", "shortHash": "b2aq5j44cv7x" } }]
      }
    }
  }
}
```

Page with `after: pageInfo.endCursor`.

## 7. Help wanted

- Publish a schema snapshot in this repo (or a CI job that refreshes it), so clients can
  codegen without hitting production.
- Either restore a playground at `/playground` or remove the link from the READMEs.
- Document the **write** path (draft creation, publishing, upload) with the same level of
  evidence as the read path above.
