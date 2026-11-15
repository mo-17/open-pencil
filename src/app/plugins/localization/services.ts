import { contribution, plugin, type AppPluginLocalizedText } from './entries'

export const ZH_CN_SERVICE_PLUGINS: Readonly<Partial<Record<string, AppPluginLocalizedText>>> =
  Object.freeze({
    'open-pencil.supabase-schema-inspector': plugin(
      'Supabase 架构检查器',
      '通过受审核的只读连接器读取 Supabase 项目的有界数据库架构，不会修改数据。',
      {
        'supabase.schema-inspector': contribution(
          'Supabase 架构检查器',
          '使用固定的 Supabase Management API 域名读取表、字段和关系。'
        ),
        'inspect-schema': contribution(
          '检查数据库架构',
          '读取一个项目和 schema 的有界结构目录；需要单独配置 Supabase 个人访问令牌。'
        ),
        'management-pat': contribution(
          'Supabase 个人访问令牌',
          '由中央凭据存储保管，仅在调用 Supabase Management API 时由宿主注入。'
        )
      }
    ),
    'open-pencil.airtable': plugin(
      'Airtable 记录',
      '通过受审核的只读连接器读取一页有界 Airtable 记录，不会创建、更新或删除记录。',
      {
        'airtable.records': contribution(
          'Airtable 记录',
          '使用固定的 Airtable API 域名按 Base ID 与 Table ID 读取记录。'
        ),
        'list-records': contribution(
          '列出 Airtable 记录',
          '最多读取一百条记录，并将字段转换为有界名称和值列表。'
        ),
        'access-token': contribution(
          'Airtable 个人访问令牌',
          '由中央凭据存储保管，仅在调用固定 Airtable API 时由宿主注入。'
        )
      }
    ),
    'open-pencil.supabase-business': plugin(
      'Supabase 数据表',
      '通过受审核的连接器查询或修改 Supabase 数据表，并遵守项目的 RLS 与会话权限。',
      {
        'supabase.tables': contribution(
          'Supabase 数据表',
          '项目域名由严格的 projectRef 模板生成；密钥和访问令牌只由宿主在运行时注入。'
        ),
        'query-rows': contribution('查询数据行', '使用有界列、筛选、排序和数量限制查询数据行。'),
        'insert-rows': contribution(
          '新增数据行',
          '向指定数据表新增有界字段；每次执行都需要人工确认。'
        ),
        'update-rows': contribution(
          '更新数据行',
          '只在提供非空筛选条件时更新数据行；每次执行都需要人工确认。'
        ),
        'delete-rows': contribution(
          '删除数据行',
          '只在提供非空筛选条件时删除数据行；每次执行都需要人工确认。'
        ),
        'publishable-key': contribution(
          'Supabase 可发布密钥',
          '由中央凭据存储保管，并作为经过审核的 apikey 请求头由宿主注入。'
        ),
        'access-token': contribution(
          'Supabase 访问令牌',
          '由中央凭据存储保管，并在运行时作为 Bearer 令牌由宿主注入。'
        )
      }
    ),
    'open-pencil.stripe': plugin(
      'Stripe 结账与计费',
      '通过受审核的连接器读取商品和价格，或在每次确认后创建托管结账会话。',
      {
        'stripe.billing': contribution(
          'Stripe 结账与计费',
          '仅访问固定 Stripe API，密钥由宿主在运行时注入，不进入设计文档。'
        ),
        'get-product': contribution('读取 Stripe 商品', '按商品 ID 读取有界商品摘要。'),
        'get-price': contribution('读取 Stripe 价格', '按价格 ID 读取有界价格与周期摘要。'),
        'create-checkout-session': contribution(
          '创建 Stripe 结账会话',
          '使用固定字段创建托管结账会话；每次执行都需要人工确认。'
        ),
        'secret-key': contribution(
          'Stripe 密钥',
          '由中央凭据存储保管，仅在调用固定 Stripe API 时由宿主注入。'
        )
      }
    ),
    'open-pencil.resend-email': plugin(
      'Resend 邮件',
      '通过受审核的连接器查询或发送有界邮件；发送操作每次都需要人工确认。',
      {
        'resend.email': contribution(
          'Resend 邮件',
          '仅访问固定 Resend API，API 密钥由宿主在运行时注入。'
        ),
        'get-email': contribution('查询邮件', '按 Resend 邮件 ID 查询已发送邮件的有界摘要。'),
        'send-email': contribution(
          '发送邮件',
          '发送文本或 HTML 邮件，不允许附件、自定义请求头或自定义网络地址。'
        ),
        'api-key': contribution(
          'Resend API 密钥',
          '由中央凭据存储保管，仅在调用固定 Resend API 时由宿主注入。'
        )
      }
    ),
    'open-pencil.neon-postgres': plugin(
      'Neon Postgres 项目',
      '通过受审核的只读连接器列出或搜索一页有界的 Neon 项目，不会更改数据库资源。',
      {
        'neon.projects': contribution('Neon 项目', '使用固定的 Neon API 域名读取有界项目列表。'),
        'list-projects': contribution(
          '列出 Neon 项目',
          '列出或搜索一页 Neon 项目，不会创建、修改或删除数据库资源。'
        ),
        'api-key': contribution(
          'Neon API 密钥',
          '请在 Neon 创建个人、组织或项目级 API 密钥并粘贴一次；无需额外 scope。密钥由中央凭据存储保管，仅在调用固定 Neon API 时注入。'
        )
      }
    ),
    'open-pencil.sentry': plugin(
      'Sentry 问题',
      '通过受审核的只读连接器列出指定 Sentry 组织的问题摘要。',
      {
        'sentry.issues': contribution(
          'Sentry 问题',
          '使用固定的 Sentry API 域名读取指定组织的有界问题列表。'
        ),
        'list-issues': contribution(
          '列出组织问题',
          '按组织标识列出一页问题摘要，不会读取事件载荷。'
        ),
        'access-token': contribution(
          'Sentry 身份验证令牌',
          '请粘贴仅具事件读取权限的 Sentry 内部集成令牌；最小 scope：event:read。令牌由中央凭据存储保管，仅在调用固定 Sentry API 时注入。'
        )
      }
    ),
    'open-pencil.hubspot': plugin(
      'HubSpot 联系人',
      '通过受审核的只读连接器读取 HubSpot CRM 联系人的基本信息。',
      {
        'hubspot.contacts': contribution(
          'HubSpot 联系人',
          '使用固定的 HubSpot API 域名读取有界联系人列表。'
        ),
        'list-contacts': contribution(
          '列出联系人',
          '列出一页仅包含基本身份字段的 HubSpot 联系人。'
        ),
        'access-token': contribution(
          'HubSpot 访问令牌',
          '请使用 HubSpot 私有应用令牌或 OAuth 访问令牌；最小 scope：crm.objects.contacts.read。令牌由中央凭据存储保管，仅在调用固定 HubSpot API 时注入。'
        )
      }
    ),
    'open-pencil.apollo': plugin(
      'Apollo 名单',
      '通过受审核的只读连接器读取 Apollo 中已保存的联系人和账户名单。',
      {
        'apollo.lists': contribution('Apollo 名单', '使用固定的 Apollo API 域名读取有界名单列表。'),
        'list-lists': contribution(
          '列出 Apollo 名单',
          '列出已保存的 Apollo 名单，不会消耗数据补全额度。'
        ),
        'api-key': contribution(
          'Apollo API 密钥',
          '请创建仅具名单读取权限的 Apollo API 密钥并粘贴一次；最小 OAuth scope：tags_list。密钥由中央凭据存储保管，仅作为 x-api-key 调用固定 Apollo API。'
        )
      }
    ),
    'open-pencil.posthog': plugin(
      'PostHog 洞察（美国区）',
      '通过受审核的只读连接器列出一个 PostHog 美国云项目中已保存的洞察。',
      {
        'posthog.insights-us': contribution(
          'PostHog 洞察（美国区）',
          '仅访问固定的 PostHog 美国云 API，不授予欧洲区或自托管域名网络权限。'
        ),
        'list-insights': contribution(
          '列出洞察',
          '列出指定 PostHog 美国云项目的一页缓存洞察元数据。'
        ),
        'personal-api-key': contribution(
          'PostHog 个人 API 密钥',
          '请粘贴 PostHog 个人 API 密钥；最小 scope：insight:read。此连接器仅适用于美国云，欧洲区和自托管来源需要单独审核。'
        )
      }
    ),
    'open-pencil.asana': plugin(
      'Asana 工作区',
      '通过受审核的只读连接器列出当前 Asana 用户可见的工作区。',
      {
        'asana.workspaces': contribution(
          'Asana 工作区',
          '使用固定的 Asana API 域名读取有界工作区列表。'
        ),
        'list-workspaces': contribution('列出工作区', '列出一页有界的 Asana 工作区标识和名称。'),
        'access-token': contribution(
          'Asana 访问令牌',
          '请粘贴具工作区读取权限的 Asana OAuth 令牌或个人访问令牌；最小 scope：workspaces:read。令牌仅在调用固定 Asana API 时注入。'
        )
      }
    ),
    'open-pencil.zotero': plugin(
      'Zotero 顶层条目',
      '通过受审核的只读连接器列出指定 Zotero 用户文库中的顶层书目条目。',
      {
        'zotero.top-items': contribution(
          'Zotero 顶层条目',
          '使用固定的 Zotero API 域名读取有界书目条目列表。'
        ),
        'list-top-items': contribution(
          '列出顶层条目',
          '列出一页最近修改的顶层书目条目，不读取子笔记或附件。'
        ),
        'api-key': contribution(
          'Zotero API 密钥',
          '请创建专用的只读 Zotero API 密钥，并单独填写数字用户 ID；最小 scope：library:read。密钥仅作为 Zotero-API-Key 调用固定 API。'
        )
      }
    ),
    'open-pencil.heygen': plugin(
      'HeyGen 虚拟人',
      '通过受审核的只读连接器列出当前 HeyGen 账户可用的虚拟人，不会启动视频生成。',
      {
        'heygen.avatars': contribution(
          'HeyGen 虚拟人',
          '使用固定的 HeyGen API 域名读取有界虚拟人目录。'
        ),
        'list-avatars': contribution(
          '列出虚拟人',
          '列出当前 HeyGen 账户可用的虚拟人目录，不会创建视频。'
        ),
        'api-key': contribution(
          'HeyGen API 密钥',
          '请粘贴 HeyGen API 密钥；无需额外 scope。此连接器只列出可用虚拟人，密钥仅作为 x-api-key 调用固定 HeyGen API。'
        )
      }
    ),
    'open-pencil.linear': plugin(
      'Linear 问题',
      '通过宿主审核的固定只读 GraphQL 查询列出 Linear 问题。',
      {
        'linear.issues': contribution(
          'Linear 问题',
          '仅向固定的 Linear GraphQL API 提交宿主审核的只读查询。'
        ),
        'list-issues': contribution(
          '列出问题',
          '通过固定的只读 GraphQL 文档列出一页 Linear 问题摘要。'
        ),
        'access-token': contribution(
          'Linear OAuth 访问令牌',
          '请使用 Linear OAuth 访问令牌，以确保 Authorization Bearer 格式明确；最小 scope：read。令牌由中央凭据存储保管。'
        )
      }
    ),
    'open-pencil.openai-developers': plugin(
      'OpenAI 模型',
      '通过受审核的只读连接器列出一个 OpenAI API 项目密钥可用的模型。',
      {
        'openai.models': contribution('OpenAI 模型', '仅访问固定的 OpenAI API 模型列表端点。'),
        'list-models': contribution('列出模型', '列出模型标识和基本所有权元数据，不发起模型推理。'),
        'api-key': contribution(
          'OpenAI API 密钥',
          '请粘贴 OpenAI 项目 API 密钥；最小权限：models.read。此连接器只调用模型列表端点，密钥由中央凭据存储保管。'
        )
      }
    ),
    'open-pencil.box': plugin(
      'Box 根目录项目',
      '通过受审核的只读连接器列出已授权 Box 根目录中的文件、文件夹和网页链接。',
      {
        'box.root-items': contribution(
          'Box 根目录项目',
          '使用固定的 Box API 域名读取根文件夹中的有界项目列表。'
        ),
        'list-root-items': contribution(
          '列出根目录项目',
          '从 Box 文件夹 0 列出一页使用标记分页的项目。'
        ),
        'access-token': contribution(
          'Box OAuth 访问令牌',
          '请手动完成 Box OAuth，并粘贴具根目录读取权限的访问令牌；最小 scope：root_readonly。令牌仅在调用固定 Box API 时注入。'
        )
      }
    ),
    'open-pencil.slack': plugin(
      'Slack 公开频道',
      '通过受审核的只读连接器列出 Slack 公开频道，不会读取消息或私密会话。',
      {
        'slack.public-channels': contribution(
          'Slack 公开频道',
          '使用固定的 Slack API 域名读取公开频道列表。'
        ),
        'list-public-channels': contribution(
          '列出公开频道',
          '列出一页明确为公开且未归档的 Slack 频道。'
        ),
        'access-token': contribution(
          'Slack 机器人或用户令牌',
          '请手动安装具 channels:read 权限的 Slack 应用，并粘贴机器人或用户令牌；最小 scope：channels:read。令牌仅在调用固定 Slack API 时注入。'
        )
      }
    ),
    'open-pencil.google-calendar': plugin(
      'Google 日历事件',
      '通过受审核的只读连接器列出 Google 主日历中时间范围明确的事件元数据。',
      {
        'google-calendar.events': contribution(
          'Google 日历事件',
          '使用固定的 Google Calendar API 域名读取主日历事件。'
        ),
        'list-events': contribution(
          '列出事件',
          '在明确的时间窗口内列出一页展开后的主日历事件实例。'
        ),
        'access-token': contribution(
          'Google 日历 OAuth 访问令牌',
          '请手动完成生产 OAuth 同意流程和敏感 scope 验证后粘贴访问令牌；最小 scope：https://www.googleapis.com/auth/calendar.events.readonly。发布验证仍是人工 TODO。'
        )
      }
    ),
    'open-pencil.sharepoint': plugin(
      'SharePoint 根站点',
      '通过受审核的只读连接器读取 Microsoft Graph 中 SharePoint 根站点的基本元数据。',
      {
        'sharepoint.root-site': contribution(
          'SharePoint 根站点',
          '仅使用固定的 Microsoft Graph API 读取租户根站点身份。'
        ),
        'get-root-site': contribution('读取根站点', '读取租户根站点的基本身份，不遍历文档库。'),
        'access-token': contribution(
          'Microsoft Graph 访问令牌',
          '请手动完成 Microsoft Entra 应用注册和租户同意后粘贴令牌；最小 scope：Sites.Read.All。首版仅读取根站点元数据。'
        )
      }
    ),
    'open-pencil.outlook-email': plugin(
      'Outlook 邮件文件夹',
      '通过受审核的只读连接器列出 Outlook 邮件文件夹元数据，不会读取或发送邮件正文。',
      {
        'outlook.mail-folders': contribution(
          'Outlook 邮件文件夹',
          '使用固定的 Microsoft Graph API 读取顶层邮件文件夹。'
        ),
        'list-mail-folders': contribution(
          '列出邮件文件夹',
          '列出当前用户的顶层邮件文件夹及有界数量元数据。'
        ),
        'access-token': contribution(
          'Microsoft Graph 访问令牌',
          '请粘贴 Microsoft Graph OAuth 访问令牌；最小 scope：Mail.ReadBasic。首版仅列出文件夹元数据，邮件正文和发送能力不会进入 MCP。'
        )
      }
    ),
    'open-pencil.outlook-calendar': plugin(
      'Outlook 日历事件',
      '通过受审核的只读连接器列出明确时间窗口内的 Outlook 基本事件实例。',
      {
        'outlook-calendar.events': contribution(
          'Outlook 日历事件',
          '使用固定的 Microsoft Graph API 读取默认日历事件。'
        ),
        'list-events': contribution('列出日历事件', '列出一页默认日历中的基本事件实例。'),
        'access-token': contribution(
          'Microsoft Graph 访问令牌',
          '请粘贴 Microsoft Graph OAuth 访问令牌；最小 scope：Calendars.ReadBasic。更丰富的日历内容不在此连接器授权范围内。'
        )
      }
    ),
    'open-pencil.teams': plugin(
      'Microsoft Teams 团队',
      '通过受审核的只读连接器列出当前工作或学校账户直接加入的团队。',
      {
        'teams.joined-teams': contribution(
          'Microsoft Teams 团队',
          '使用固定的 Microsoft Graph API 读取当前用户直接加入的团队。'
        ),
        'list-joined-teams': contribution('列出已加入团队', '列出当前用户直接加入的团队基本身份。'),
        'access-token': contribution(
          'Microsoft Graph 访问令牌',
          '请使用工作或学校 Microsoft 账户完成委托授权并粘贴令牌；最小 scope：Team.ReadBasic.All。此 scope 不适用于个人 Microsoft 账户。'
        )
      }
    ),
    'open-pencil.google-drive-storage': plugin(
      'Google Drive 存储',
      '通过宿主审核的 Google Drive 适配器保存和同步 OpenPencil 文档。',
      {
        'google-drive': contribution(
          'Google Drive',
          '读取、写入和删除文档，并支持变更跟踪与可恢复上传；OAuth 和网络请求仅由宿主管理。'
        )
      }
    ),
    'open-pencil.onedrive-storage': plugin(
      'OneDrive 存储',
      '通过宿主审核的 Microsoft OneDrive 适配器保存和同步 OpenPencil 文档。',
      {
        onedrive: contribution(
          'OneDrive',
          '读取、写入和移入回收站，并支持可恢复上传；OAuth 和网络请求仅由宿主管理。'
        )
      }
    ),
    'open-pencil.aliyun-drive-storage': plugin(
      '阿里云盘存储',
      '通过宿主审核的阿里云盘适配器保存和同步 OpenPencil 文档。',
      {
        'aliyun-drive': contribution(
          '阿里云盘',
          '读取、写入和移入回收站，并支持可恢复上传；OAuth 和网络请求仅由宿主管理。'
        )
      }
    ),
    'open-pencil.baidu-netdisk-storage': plugin(
      '百度网盘存储',
      '通过宿主审核的百度网盘适配器保存和同步 OpenPencil 文档。',
      {
        'baidu-netdisk': contribution(
          '百度网盘',
          '读取、写入和移入回收站，并支持可恢复上传；OAuth 和网络请求仅由宿主管理。'
        )
      }
    )
  })
