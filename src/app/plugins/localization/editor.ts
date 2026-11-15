import { contribution, plugin, type AppPluginLocalizedText } from './entries'

export const ZH_CN_EDITOR_PLUGINS: Readonly<Partial<Record<string, AppPluginLocalizedText>>> =
  Object.freeze({
    'open-pencil.marketplace-catalog': plugin(
      'OpenPencil 插件目录',
      '公开插件目录、搜索分类、分页和详情；安装由编辑器完成。',
      {
        'marketplace-catalog': contribution(
          '插件目录',
          '读取明确配置的公开目录并提供搜索、分类与详情，不自动安装或执行插件。'
        )
      }
    ),
    'open-pencil.course-player': plugin(
      'OpenPencil 课程播放器',
      '课程视频、可视化章节、进度恢复与练习附件。',
      {
        'course-player': contribution(
          '课程播放器',
          '播放公开 HTTPS 视频，按章节学习；学习进度仅保存在当前浏览器。'
        )
      }
    ),
    'marketplace.business-board': plugin(
      'OpenPencil 业务工作区（市场版）',
      '明细行编辑与看板、四周日历、甘特视图。',
      {
        'business-board': contribution(
          '业务工作区',
          '编辑记录、数量和整数分单价；运行时修改仅保留在当前页面，业务提交请使用业务表单。'
        )
      }
    ),
    'open-pencil.business-board': plugin(
      'OpenPencil 业务工作区',
      '明细行编辑与看板、四周日历、甘特视图。',
      {
        'business-board': contribution(
          '业务工作区',
          '编辑记录、数量和整数分单价；运行时修改仅保留在当前页面，业务提交请使用业务表单。'
        )
      }
    ),
    'open-pencil.walktour': plugin(
      'OpenPencil 操作引导',
      '为可编辑子图层配置分步说明和目标高亮。',
      {
        walktour: contribution('操作引导', '手动开始、前后切换与结束；只显示引导，不执行业务操作。')
      }
    ),
    'open-pencil.alert': plugin('OpenPencil 提示条', '带语义颜色与关闭操作的消息提示。', {
      alert: contribution('提示条', '配置类型、外观、文字和无障碍通告；关闭仅影响当前预览实例。')
    }),
    'open-pencil.progress': plugin('OpenPencil 进度展示', '条形与环形进度，支持不确定状态。', {
      progress: contribution(
        '进度展示',
        '配置展示值与外观，尚未连接真实任务；不确定状态不显示百分比。'
      )
    }),
    'open-pencil.tooltip': plugin('OpenPencil 提示说明', '悬停、聚焦或触摸查看纯文本提示。', {
      tooltip: contribution('提示说明', '配置触发文字、提示内容、位置和延迟。')
    }),
    'open-pencil.skeleton': plugin('OpenPencil 加载占位', '可配置的静态或脉冲加载占位。', {
      skeleton: contribution('加载占位', '调整占位形状、行数、颜色与动画。')
    }),
    'open-pencil.org-chart': plugin('OpenPencil 组织架构图', '展示可编辑的本地组织层级。', {
      'org-chart': contribution(
        '组织架构图',
        '配置卡片内容、上级关系、横纵布局和折叠分支；不连接企业通讯录。'
      )
    }),
    'open-pencil.pagination': plugin('OpenPencil 分页', '为列表与搜索结果提供可绑定的页码导航。', {
      pagination: contribution('分页', '配置总条数、每页条数和页码，支持页面或文档数值状态绑定。')
    }),
    'open-pencil.descriptions': plugin('OpenPencil 描述列表', '按标签与内容展示本地详情信息。', {
      descriptions: contribution(
        '描述列表',
        '编辑字段条目、列数、布局、密度与配色；不自动读取业务数据。'
      )
    }),
    'open-pencil.empty-state': plugin('OpenPencil 空状态', '可编辑的图形与文字占位。', {
      'empty-state': contribution('空状态', '调整空盒或搜索图形、标题说明与对齐。')
    }),
    'open-pencil.avatar': plugin('OpenPencil 头像', '本地图片与文字回退头像。', {
      avatar: contribution('头像', '配置姓名、形状、配色与尺寸；使用本地图片填充。')
    }),
    'open-pencil.badge': plugin('OpenPencil 角标', '文字宿主上的数字或装饰圆点。', {
      badge: contribution('角标', '配置数量、溢出上限、位置与配色。')
    }),
    'open-pencil.timeline': plugin('OpenPencil 时间线', '按顺序展示本地事件。', {
      timeline: contribution('时间线', '编辑事件标题、说明、时间文字和状态。')
    }),
    'open-pencil.chip': plugin('OpenPencil 交互标签', '可选择和移除的内容标签。', {
      chip: contribution('交互标签', '配置文字、颜色与外观；选择和移除只影响当前预览实例。')
    }),
    'open-pencil.vr-tour': plugin(
      'OpenPencil VR 看房',
      '使用 360° 全景图片与房间热点制作可导出的看房体验。',
      {
        'vr-tour': contribution(
          'VR 看房',
          '配置房间、全景图与跳转热点；画布离线示意，桌面预览及 React/Vue 导出支持全景互动。'
        )
      }
    ),
    'open-pencil.map': plugin(
      'OpenPencil 地图',
      '可编辑地图模块，生成的 Web 项目使用经过审核的 MapLibre 适配器。',
      {
        map: contribution('地图', '添加可编辑地图，并配置样式、中心点、缩放级别、标记与图层。')
      }
    ),
    'open-pencil.chart': plugin('OpenPencil 图表', '用于展示有界结构化数据的可编辑图表模块。', {
      chart: contribution('图表', '添加可配置类型、标签、数值和颜色的图表。')
    }),
    'open-pencil.rich-text': plugin('OpenPencil 富文本', '使用有界文档模型编辑和输出富文本内容。', {
      'rich-text': contribution('富文本', '添加支持标题、列表、链接、引用与代码块的可编辑富文本。')
    }),
    'open-pencil.html': plugin('</> HTML', '在严格沙箱和内容安全策略中展示已编辑的 HTML。', {
      html: contribution('</> HTML', '添加不执行脚本的 HTML 内容模块。')
    }),
    'open-pencil.video': plugin(
      'OpenPencil 视频',
      '播放用户明确配置的公共 HTTPS 视频，并提供受控播放选项。',
      {
        video: contribution('视频', '添加视频源、封面、播放控件、循环、静音与尺寸适配。')
      }
    ),
    'open-pencil.table': plugin('OpenPencil 表格', '编辑并展示有界的纯文本行列数据。', {
      table: contribution('表格', '添加可配置表头、斑马纹和颜色的静态表格。')
    }),
    'open-pencil.slide-menu': plugin('OpenPencil 滑出菜单', '从上下左右弹出边缘菜单或模态窗口。', {
      'slide-menu': contribution('滑出菜单', '添加带安全跳转项、遮罩和关闭行为的弹出菜单。')
    }),
    'open-pencil.dropdown-menu': plugin(
      'OpenPencil 下拉菜单',
      '提供可配置触发方式、弹出位置、项目状态与安全链接的无障碍下拉菜单。',
      {
        'dropdown-menu': contribution(
          '下拉菜单',
          '添加支持键盘、分隔线、快捷键提示、禁用项和危险项的扁平菜单。'
        )
      }
    ),
    'open-pencil.upload-button': plugin(
      'OpenPencil 上传按钮',
      '仅在用户设备上选择并校验文件，不会上传或持久化。',
      {
        'upload-button': contribution('上传按钮', '添加支持类型、数量和大小校验的本地文件选择器。')
      }
    ),
    'open-pencil.modal': plugin(
      'OpenPencil 模态弹窗',
      '打开可配置关闭规则、底部操作和响应式宽度的无障碍对话框。',
      {
        modal: contribution('模态弹窗', '添加有界纯文本标题、正文、遮罩、关闭按钮与底部操作。')
      }
    ),
    'open-pencil.lottie': plugin(
      'OpenPencil Lottie 动画',
      '展示受限的内嵌 Lottie JSON 或经确认加载的公共 HTTPS 动画。',
      {
        lottie: contribution('Lottie 动画', '添加不含表达式、外部图片、音频或外部字体的矢量动画。')
      }
    ),
    'open-pencil.slider': plugin(
      'OpenPencil 滑块与范围选择',
      '配置单值或双端范围、步长、初值和外观；交互值仅保留于本次预览。',
      {
        slider: contribution(
          '滑块与范围选择',
          '配置单值或双端范围、步长、初值和外观；交互值仅保留于本次预览。'
        )
      }
    ),
    'open-pencil.rating': plugin(
      'OpenPencil 评分',
      '配置星数、半星、初值、清空及只读状态；交互值仅保留于本次预览。',
      {
        rating: contribution(
          '评分',
          '配置星数、半星、初值、清空及只读状态；交互值仅保留于本次预览。'
        )
      }
    ),
    'open-pencil.stepper': plugin(
      'OpenPencil 步骤条',
      '可视化编辑步骤、说明、完成与错误状态；点击不会提交表单。',
      {
        stepper: contribution('步骤条', '可视化编辑步骤、说明、完成与错误状态；点击不会提交表单。')
      }
    ),
    'open-pencil.breadcrumb': plugin(
      'OpenPencil 面包屑',
      '编辑导航项目和安全链接，配置分隔符、换行与外观。',
      {
        breadcrumb: contribution('面包屑', '编辑导航项目和安全链接，配置分隔符、换行与外观。')
      }
    ),
    'open-pencil.carousel': plugin(
      'OpenPencil 轮播图',
      '可视化编辑图片与文字，支持键盘操作、指示点、箭头和可暂停自动播放。',
      {
        carousel: contribution(
          '轮播图',
          '添加最多十二张幻灯片，可配置图片、说明、安全链接和播放方式。'
        )
      }
    ),
    'open-pencil.data-grid': plugin(
      'OpenPencil 高级数据表格',
      '对有界类型化数据提供排序、筛选、分页和行选择。',
      {
        'data-grid': contribution(
          '高级数据表格',
          '添加最多十六列、二百行和两千个单元格的交互数据表格。'
        )
      }
    ),
    'open-pencil.clipboard-toolkit': plugin(
      '剪贴板工具箱',
      '通过宿主审核的命令复制当前选择内容。',
      {
        'copy-as-text': contribution('复制为文本', '将选中图层中的文本复制到系统剪贴板。'),
        'copy-as-svg': contribution('复制为 SVG', '将选中的矢量内容复制为 SVG 源码。'),
        'copy-as-jsx': contribution('复制为 JSX', '将选中的设计复制为 OpenPencil JSX 源码。'),
        'copy-as-png': contribution('复制为 PNG', '以 2 倍分辨率渲染选择内容并复制为 PNG。')
      }
    ),
    'open-pencil.compiler-preview-popout': plugin(
      '编译器预览悬浮窗',
      '由宿主在独立窗口中打开当前编译器预览。',
      {
        'open-compiler-preview-popout': contribution(
          '打开独立预览窗口',
          '不向插件开放 URL、窗口标签或原生窗口参数，仅由宿主打开当前预览。'
        )
      }
    ),
    'open-pencil.ai-popout': plugin('AI 独立窗口', '由宿主在独立窗口中打开当前 AI 对话。', {
      'open-ai-popout': contribution(
        '打开 AI 独立窗口',
        '不向插件开放对话内容、窗口标签或原生窗口参数，仅由宿主打开当前 AI 对话。'
      )
    }),
    'open-pencil.tauri-react-exporter': plugin(
      'Tauri React 导出器',
      '将当前文档打包为 Tauri 2 与 React 源码项目。',
      {
        'tauri-react-source': contribution(
          '导出 Tauri React 源码',
          '生成源码 ZIP，不安装依赖、不运行 Cargo，也不执行生成代码。'
        )
      }
    ),
    'open-pencil.expo-react-native-exporter': plugin(
      'Expo React Native 导出器',
      '将支持的静态设计子集打包为 Expo React Native 源码项目。',
      {
        'expo-react-native-source': contribution(
          '导出 Expo React Native 源码',
          '生成原生组件源码 ZIP，并明确记录尚不支持的 Web 行为。'
        )
      }
    ),
    'open-pencil.flutter-exporter': plugin(
      'Flutter 导出器',
      '将支持的静态设计子集打包为 Dart 与 Flutter 源码项目。',
      {
        'flutter-source': contribution(
          '导出 Flutter 源码',
          '生成 Flutter Widget 源码 ZIP，不调用 Flutter 构建工具。'
        )
      }
    ),
    'open-pencil.accessibility-audit': plugin(
      '静态无障碍审计',
      '运行有资源上限的静态设计检查；不等同于完整 WCAG 认证。',
      {
        'run-static-accessibility-audit': contribution(
          '运行静态无障碍审计',
          '检查对比度、文字尺寸、触控目标和动效等可静态分析的问题。'
        )
      }
    ),
    'open-pencil.design-tokens-exporter': plugin(
      '设计令牌导出器',
      '确定性导出可发布变量、集合、模式、类型、描述、值和别名。',
      {
        'design-tokens-json': contribution(
          '导出设计令牌 JSON',
          '排除隐藏变量，并对缺失别名、循环别名或模式值错误进行失败保护。'
        )
      }
    ),
    'open-pencil.figma-projection-exporter': plugin(
      'Figma 可编辑投影导出器',
      '创建由 Figma 原生可编辑图层组成的派生 .fig 投影。',
      {
        'figma-editable-projection': contribution(
          '导出 Figma 可编辑投影',
          '不会修改当前文档，也不承诺保留 OpenPencil 运行时行为。'
        )
      }
    ),
    'open-pencil.tabs': plugin('OpenPencil 标签页', '在一个有界模块中组织多个可切换内容面板。', {
      tabs: contribution('标签页', '添加支持横向或纵向布局、自动或手动激活的无障碍标签页。')
    }),
    'open-pencil.accordion': plugin(
      'OpenPencil 手风琴',
      '使用单开或多开模式组织可展开的内容项目。',
      {
        accordion: contribution('手风琴', '添加支持键盘操作、分隔线和初始展开状态的折叠面板。')
      }
    ),
    'open-pencil.qr-barcode': plugin(
      'OpenPencil 二维码与条形码',
      '从纯文本生成二维码或 Code 128 条形码，不访问网络。',
      {
        'qr-barcode': contribution(
          '二维码与条形码',
          '添加可配置容错级别、静区、说明文字和颜色的编码图形。'
        )
      }
    ),
    'open-pencil.markdown': plugin(
      'OpenPencil Markdown',
      '安全展示 CommonMark 或 GFM 文本，不执行原始 HTML。',
      {
        markdown: contribution('Markdown', '添加标题、段落、列表、引用、代码和安全链接等文档内容。')
      }
    ),
    'open-pencil.date-range': plugin(
      'OpenPencil 日期范围',
      '本地选择开始与结束日期，并校验范围。',
      {
        'date-range': contribution(
          '日期范围',
          '原生日期输入与范围反馈；可分别绑定起止日期状态并参与表单。'
        )
      }
    ),
    'open-pencil.cascader': plugin('OpenPencil 级联选择', '沿层级选择叶节点并绑定完整路径。', {
      cascader: contribution(
        '级联选择',
        '支持本地路径搜索、禁用分支与清除；可绑定数组状态并参与表单。'
      )
    }),
    'open-pencil.tree': plugin('OpenPencil 树与树选择', '编辑层级结构、搜索与独立选择。', {
      tree: contribution('树与树选择', '可切换树视图或下拉树，支持单选和多选。')
    }),
    'open-pencil.popover': plugin('OpenPencil 气泡浮层', '可编辑内容与本地确认反馈。', {
      popover: contribution(
        '气泡浮层与确认',
        '点击触发浮层，支持内容子图层；确认操作仅提供本地反馈。'
      )
    }),
    'open-pencil.code-block': plugin(
      'OpenPencil 代码块',
      '展示有界纯文本代码并提供主题、换行、行号和复制控制。',
      {
        'code-block': contribution('代码块', '添加不会执行代码或解释 HTML 的纯文本代码展示区域。')
      }
    ),
    'open-pencil.pdf-viewer': plugin(
      'OpenPencil PDF 查看器',
      '在生成的项目中展示用户配置的安全 PDF 来源。',
      {
        'pdf-viewer': contribution(
          'PDF 查看器',
          '添加页码、适配方式、工具栏和下载控制；画布不会请求 PDF。'
        )
      }
    ),
    'open-pencil.audio-player': plugin(
      'OpenPencil 音频播放器',
      '播放用户配置的安全音频来源并提供受控播放行为。',
      {
        'audio-player': contribution(
          '音频播放器',
          '添加标题、作者、音量、速度、预加载和循环选项；画布不会请求音频。'
        )
      }
    ),
    'open-pencil.design-system-audit': plugin(
      '设计系统审计',
      '检查设计令牌、组件变体、间距和字体使用的一致性。',
      {
        'run-design-system-audit': contribution(
          '运行设计系统审计',
          '生成有界静态报告与定位信息，不会自动修改文档。'
        )
      }
    ),
    'open-pencil.nextjs-exporter': plugin(
      'Next.js 导出器',
      '将当前文档打包为 Next.js 与 React 源码项目。',
      {
        'nextjs-source': contribution(
          '导出 Next.js 源码',
          '生成源码 ZIP，不安装依赖、不启动服务器，也不执行生成代码。'
        )
      }
    ),
    'open-pencil.capacitor-exporter': plugin(
      'Capacitor 导出器',
      '将生成的 Web 应用打包为 Capacitor 源码项目。',
      {
        'capacitor-source': contribution(
          '导出 Capacitor 源码',
          '生成可继续开发的源码 ZIP，不添加平台二进制或调用原生构建工具。'
        )
      }
    ),
    'open-pencil.electron-exporter': plugin(
      'Electron 导出器',
      '将当前文档打包为 Electron 与 React 源码项目。',
      {
        'electron-source': contribution(
          '导出 Electron 源码',
          '生成最小权限的源码 ZIP，不安装依赖或运行 Electron。'
        )
      }
    ),
    'open-pencil.vue-exporter': plugin(
      'Vue 导出器',
      '将当前文档打包为 Vite、Vue 3 与 TypeScript 源码项目。',
      {
        'vue-source': contribution(
          '导出 Vue 源码',
          '生成源码 ZIP，不安装依赖、不启动服务器，也不执行生成代码；降级项会写入导出警告。'
        )
      }
    ),
    'open-pencil.wechat-miniprogram-exporter': plugin(
      '微信小程序导出器',
      '将当前文档打包为原生微信小程序源码项目。',
      {
        'wechat-miniprogram-source': contribution(
          '导出微信小程序源码',
          '生成 WXML、WXSS、JavaScript 与配置文件 ZIP，不调用微信开发者工具，也不写入 AppID。'
        )
      }
    ),
    'open-pencil.taro-exporter': plugin(
      'Taro 导出器',
      '将当前文档打包为 Taro React 小程序源码项目。',
      {
        'taro-source': contribution(
          '导出 Taro 源码',
          '生成可继续开发的源码 ZIP，不安装依赖、不运行构建，也不执行生成代码。'
        )
      }
    ),
    'open-pencil.uni-app-exporter': plugin(
      'uni-app 导出器',
      '将当前文档打包为 Vue 与 uni-app 源码项目。',
      {
        'uni-app-source': contribution(
          '导出 uni-app 源码',
          '生成可导入开发工具的源码 ZIP，并明确记录不支持或需要人工适配的行为。'
        )
      }
    ),
    'open-pencil.mpx-exporter': plugin('Mpx 导出器', '将当前文档打包为 Mpx 小程序源码项目。', {
      'mpx-source': contribution(
        '导出 Mpx 源码',
        '生成 .mpx 组件与配置源码 ZIP，不安装依赖、不运行构建，也不写入 AppID。'
      )
    })
  })
