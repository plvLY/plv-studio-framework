import { formatDataError, loadSiteData } from '../src/lib/data-source';

try {
  const data = await loadSiteData();

  data.warnings.forEach((warning) => {
    console.warn(`[warn] ${warning}`);
  });

  const documentCount = Object.values(data.documents).reduce(
    (total, documents) => total + documents.length,
    0,
  );

  const changelogCount = Object.values(data.changelogs).reduce(
    (total, changelog) => total + changelog.entries.length,
    0,
  );

  console.log(
    `✔ 数据校验通过：${data.index.projects.length} 个项目 / ${documentCount} 篇公开文档 / ${changelogCount} 条项目动态 / ${
      data.skills?.tabs.length ?? 0
    } 个能力标签页 / ${data.engineering?.items.length ?? 0} 篇工程内容`,
  );
} catch (error) {
  console.error(formatDataError(error));
  process.exitCode = 1;
}
