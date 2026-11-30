import './removal-action-guide.css';

/** Describes the existing actions. No mutation, browser command or cleanup is
 * invoked merely by reading the guide. */
export function RemovalActionGuide() {
  const rows = [
    {
      title: '关闭画布视图',
      action: '点窗口标题的×、Ctrl+W，或焦点在画布标题/边框时按Delete。',
      result: '关闭这一个阅读窗口，资料库里的原文、成果和已保存笔记保留；同一资料的其它独立视图仍在。',
      restore: '从资料库再打开。画布历史仍可用时，也可Ctrl+Z撤销关闭；编辑器内的Ctrl+Z只撤销文字。',
      failure: '草稿、输入法组合或保存结果未确认时，先处理当前提示，不能用连续关闭绕过保存。',
    },
    {
      title: '回收摘录或资料',
      action: '用摘录行的「移入回收站…」，或资料行⋯/右键菜单中的回收操作，先看影响范围再确认。',
      result: '改变资料的活动状态；原件字节、历史和冻结来源保留，不会立即释放磁盘空间。',
      restore: '从回收站按依赖顺序还原。最近一次回收仍提供撤销入口时可Ctrl+Z；存在引用或草稿时先处理阻止原因。',
      failure: '保存相关窗口失败就不继续回收。回收结果未确认时先核对原请求，不重复发起新的删除；中断恢复可找回缺少的窗口。',
    },
    {
      title: '移除整包',
      action: '在资料库选择整包移除，核对「一并回收」和「保持现状」的明细。',
      result: '只处理确认范围内的包和独占资料；共享、已经修改或仍在使用的资料可能被保留，不能理解成磁盘文件夹全删。',
      restore: '从回收站核对包与依赖资料后还原。已保留的个人笔记和共享资料仍从原入口查找。',
      failure: '范围变了就重新预览。无法确认依赖、引用或批量上限时保持原状，不会静默删一半。',
    },
    {
      title: '收起浏览器',
      action: '用浏览器边缘的收起按钮。右侧会留下网页小标识。',
      result: '保留当前活页和标签，把阅读空间让回画布；收起不释放活页数量。',
      restore: '点侧边的网页标识恢复；工具箱的浏览器入口也仍可用。',
      failure: '网页自己崩溃或进程退出时，未发送文字不保证恢复；重要内容先存入独立笔记。',
    },
    {
      title: '关闭网页标签',
      action: '点标签的×；侧边网页标识的×会关闭对应浏览器范围，请先保存网页里的重要输入。',
      result: '销毁网页现场；这不等于清除网站账号或持久会话数据。不能承诺用画布撤销找回网站中未发送的文字。',
      restore: '再从常用网站或地址栏打开。持久档案保留已存登录数据，网站仍可要求重新登录，不保证永久登录。',
      failure: '关闭尚未确认时保留当前页并重试；不要把「收起」当作「关闭」。',
    },
    {
      title: '关闭交互讲解HTML',
      action: '关闭该讲解的阅读视图。它与真实网页浏览器是两个独立对象。',
      result: '包内讲解文件保留；页面参数能否跨关闭恢复由讲解本身决定，不会自动变成已保存笔记。',
      restore: '从本篇资料下的交互讲解再次打开。需要保留的推理和参数说明先写进笔记。',
      failure: '来源或文件暂不可用时核对本篇资料，不用另一篇同名成果替代。',
    },
    {
      title: '永久清理无引用文件',
      action: '在回收站评估可清理空间，查看文件清单，再明确确认永久清理。',
      result: '只处理列出的无引用文件；当前资料、全部现存历史、共享或近期文件仍受保护，项目外原件和备份不触碰。',
      restore: '这是永久清理，不能用Ctrl+Z找回；需要恢复时使用自己保留的备份。',
      failure: '清理中断或回执未确认时，使用原清理请求核对或继续，不能扩大为再扫一次全盘。',
    },
  ];

  return <details className="pb-removal-guide">
    <summary>关闭、回收与找回</summary>
    <section role="region" aria-label="关闭与回收操作说明">
      <p>先看要操作的是一个视图、库里的资料，还是正在运行的网页。下面说明同一操作留下什么，以及怎样回来。</p>
      <div className="pb-removal-guide-list">{rows.map(row => <article key={row.title}>
        <h3>{row.title}</h3>
        <dl>
          <div><dt>怎么操作</dt><dd>{row.action}</dd></div>
          <div><dt>会发生什么</dt><dd>{row.result}</dd></div>
          <div><dt>怎样找回</dt><dd>{row.restore}</dd></div>
          <div><dt>遇到失败</dt><dd>{row.failure}</dd></div>
        </dl>
      </article>)}</div>
    </section>
  </details>;
}
