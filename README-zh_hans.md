[繁體中文](./README-zh_hant.md)，[英文](./README.md)

# 欢迎

本仓库是关于产品、开发与社群规则的文档和讨论的主入口。这里也包含不属于其他仓库的issue，例如需要前后端耦合的新功能提案。也欢迎加入 [Matters 第三方社区 Discord](https://discord.gg/hTe8h7b39U)。

一些本仓库内的有用资源：

* [API简介](#服务器-API)
* [各仓库简介](#代码仓库)
* [架构示意图](#架构)
* [数据库文档](./doc)与[关系图](./doc/db/diagrams/summary/relationships.real.compact.svg)
* [社区约章](./CODE_OF_CONDUCT.md)
* [协作流程wiki](https://github.com/thematters/developer-resource/wiki)

# 服务器 API

Matters 使用 GraphQL 作为 API 接口。端点、鉴权请求头与可复现的示例见 [API 快速上手](./doc/api-quickstart.md)，简介见[这篇文章](https://matters.town/@robertu/%E7%A4%BE%E5%8D%80%E9%96%8B%E6%94%BE%E4%B8%80%E5%B0%8F%E6%AD%A5-matters-api-zdpuAyovU8xL9sYsV5rQfe35XhmN6okTVbnogCFH2J8cqAXCs)。原 README 指向的 Apollo Playground（`server.matters.town/playground`）目前已返回空白页。

# 架构

```mermaid
C4Context
title Matters System Architecture

Container_Ext(cloudflare, "Cloudflare", "CDN + WAF", "Protects and accelerates traffic")

Boundary(feBoundary, "Frontend", "") {
    Boundary(mattersWebBoundary, "matters.town", "thematters/matters-web") {
        Container(ssrServer, "SSR Server", "Elastic Beanstalk", "Next.js, Apollo Client")
    }
}

Boundary(beBoundary, "Backend", "") {
    Boundary(mattersServerBoundary, "matters-server", "thematters/matters-server") {
        Container(apiServer, "API Server","Elastic Beanstalk", "Handles GraphQL requests and Payment/Oauth callbacks")
  ContainerQueue(queues, "Job Queue", "SQS", "")
        Container(queuejob, "Job Worker", "Lambda", "Processes jobs from queues")
        Container(cronjob, "Cronjob", "Lambda", "Handles cronjob")
    }
    Boundary(thirdPartiesBoundary, "Third Party Providers", "") {
        Container_Ext(stripe, "Stripe", "", "Supports fiat payment")
        Container_Ext(likecoin, "Likecoin", "", "Supports likecoin payment") 
        Container_Ext(sendgrid, "SendGrid", "", "Sends Emails")
        Container_Ext(gcp, "GCP", "", "Support translation")
        Container_Ext(opensea, "OpenSea", "", "Support NFT queries for users")
        Container_Ext(sentry, "Sentry", "", "Monitors logging")
    }
}

Boundary(storageBoundary, "Storage", "") {
    ContainerDb(databases, "Postgres", "RDS", "Stores application data")
    Container(cache, "Cache", "Elasticache", "Improves read performance")
    Container(image, "Images Storage", "Cloudflare Images", "Serves images through CDN")
    Container(audio, "Audio Storage", "S3 + CloudFront", "Serves Audio files")
    Container(search, "Search Server", "EC2, Postgresql", "Fulltext search")
    Container_Ext(ipfs, "IPFS/IPNS", "Storacha, Pinata", "Articles IPFS/IPNS storage")
    ContainerDb(bigquery, "BigQuery", "BigQuery", "Stores analytics data and audit logs")
}


Rel(cloudflare, ssrServer, "Filtered traffic", "HTTPS")
Rel(ssrServer, apiServer, "GraphQL queries", "HTTPS")
Rel(apiServer, queues,  "Events", "")
Rel(queues, queuejob,  "Trigger", "")

```

# 代码仓库

以下为 Matters Lab 代码仓库结构与分工。

## 后端
- [server](https://github.com/thematters/matters-server): Matters 服务器主仓库。使用 Typescript，基于 [Apollo Server](https://github.com/apollographql/apollo-server)建构 GraphQL API。
- [contracts](https://github.com/thematters/contracts): 智能合约。
- [lambda functions](https://github.com/thematters/lambda-handlers): 队列与定时任务。
- [query cache](https://github.com/thematters/apollo-response-cache): 用于缓存控制与清理的 GraphQL directives 及 Apollo Server 插件。

## 前端
- [web](https://github.com/thematters/matters-web): Matters 网页客户端主仓库。使用 Typescript，基于 [React](https://reactjs.org/)，[Nextjs](https://nextjs.org/) 与 [Apollo Client](https://github.com/apollographql/apollo-client)。
- [editor](https://github.com/thematters/matters-editor): Matters.Town 所见即所得编辑器，基于 [Tiptap](https://tiptap.dev/)。
- [upload client](https://github.com/thematters/apollo-upload-client): GraphQL文件上传组件。Fork 自 [apollo-upload-client](https://github.com/jaydenseric/apollo-upload-client)，支持 persistence query。

## 通用
- [slugify](https://github.com/thematters/slugify): 支持 CJK charset 的 [slugify](https://github.com/simov/slugify)。
- [docker](https://github.com/thematters/matters-docker): Matters Lab 使用的 docker 镜像。
- [slack notification](https://github.com/thematters/matters-slacknoti): slack 通知服务 AWS lambda 函数，用于开發操作流程中的通知。

# 点对点客户端

Matters 在持续探索更好的点对点信息分發的机制和协议。以下是一些相关客户端。
* [Hypha Publication](https://github.com/hypha-publication): 实验性项目，对接 Matters 服务器的点对点客户端。
  * [Hypha Desktop](https://github.com/hypha-publication/hypha-desktop): 桌面版客户端，基于[Election.js](https://www.electronjs.org/) 与 [IPFS](https://ipfs.io/)
 。可以直接下载作爲IPFS浏览器使用。
  * [Hypha Extension](https://github.com/hypha-publication/hypha-extension): 浏览器插件客户端，基于 [js-ipfs](https://github.com/ipfs/js-ipfs) 与 [orbit-db](https://github.com/orbitdb/orbit-db)。可用于加密的点对点通信等功能。目前尚未完工。
* [Beaker Browser](https://github.com/beakerbrowser/beaker):    一个较爲成熟的点对点浏览器，支持 [`://dat` 协议](https://dat.foundation/)。目前有关于将 Matters 通过[unwalled.garden 协议](https://github.com/beakerbrowser/unwalled.garden)  与 [Hyperdrive](https://github.com/hypercore-protocol/hyperdrive) 适配到Beaker Browser的[讨论](https://github.com/beakerbrowser/unwalled.garden/issues/51)与实验。


# 社区项目

- [MatREQ](https://matters.town/@jugu/%E9%9D%9E%E5%AE%98%E6%96%B9-matters%E8%A8%B1%E9%A1%98%E6%B1%A0-zdpuAxEfdxG6MdBHnE7rEvCeAG6TPay6i8ychgiq2EoRRMv2s): 向 Matters 用户[请求特定主题的文章](https://mat.52tw.cc/)。
- [matters 消音器](https://matters.town/@deserve/%E4%BD%BF%E7%94%A8%E8%BF%99%E4%B8%AA%E6%B5%8F%E8%A7%88%E5%99%A8%E6%89%A9%E5%B1%95%E4%B8%80%E9%94%AE%E5%BC%80%E5%90%AFmatters%E7%9A%84%E5%85%A8%E7%AB%99%E5%B1%8F%E8%94%BD-%E6%8B%89%E9%BB%91-%E9%9D%99%E9%9F%B3%E5%8A%9F%E8%83%BD-zdpuAwGnxxMnyvaBJwCszuRrHjqprMohMPkXXWfYYKwEzvkrX): 浏览器插件，用于屏蔽特定用户，支持共享黑名单。有[Chrome](https://chrome.google.com/webstore/detail/matters-%E6%B6%88%E9%9F%B3%E5%99%A8/hpbebebpjajeiadiakgckpahmhkbkpoa) 与 [Firefox](https://addons.mozilla.org/zh-CN/firefox/addon/matters-%E6%B6%88%E9%9F%B3%E5%99%A8/) 两个版本，[代码开源](https://github.com/contributionls/matters-muter)。
- [matters2ipfs](https://matters.town/@deserve/matters%E6%96%87%E7%AB%A0%E7%8E%B0%E5%9C%A8%E5%8F%AF%E4%BB%A5%E4%B8%80%E9%94%AE%E5%9C%A8%E7%BA%BF%E8%BD%AC%E4%B8%BA%E5%A2%99%E5%86%85%E9%93%BE%E6%8E%A5%E4%BA%86-zdpuB1bvMnsAr4APk12FmdRxcqMaEsRo46vKE7p6Arvsg4YiF): 将 Matters 文章转为 ipfs 链接，可以在墙内打开，[代码开源](https://github.com/contributionls/matters2ipfs).
- [matters 个人网站](https://matters.town/@vibertthio/%E7%9C%9F%E6%AD%A3%E5%8E%BB%E4%B8%AD%E5%BF%83%E5%AA%92%E9%AB%94%E7%9A%84%E7%AC%AC%E4%B8%80%E6%AD%A5-%E5%81%9A%E4%B8%80%E5%80%8B-matters-%E7%9A%84%E7%AC%AC%E4%B8%89%E6%96%B9%E7%B6%B2%E7%AB%99-zdpuArgJXADPgWJ8TfvRWWStTvkYC1vqCTV6fHayisbrABkBp): 通过 Matters.Town 备份的个人网站，[代码开源](https://github.com/vibertthio/matters-third-party)。

# 名誉榜

感谢以下贡献者的协助，让我们的产品更加安全。你可以通过拉取请求加入自己的名字。
* huli ([GitHub](https://github.com/aszx87410), [HitCon](https://zeroday.hitcon.org/user/aszx87410))
  * CORS misconfiguration
  * 圖片 XSS
  * iframe open redirect
  * 登陆页重定向 XSS
* catding ([GitHub](https://github.com/catdingding), [Matters](https://matters.town/@catding))
  * 上传文件至 IPFS 时缺少大小或者域名检查
* [Aidil Arief](https://www.facebook.com/aidilarf.co.id)
  * 登陆页重定向 XSS
* Letztek
  * 外部 URL 上传 SSRF
  * DNS rebinding 与重定向绕过
  * GraphQL Playground 在正式环境暴露
