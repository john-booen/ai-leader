const { buildReadinessReport } = require("./readiness");

function yesNo(v) {
  return v ? "OK" : "MISSING";
}

function main() {
  const report = buildReadinessReport();

  console.log("=== 第2阶段就绪检查 ===");
  console.log(`env file: ${report.env_file}`);
  console.log(`env file exists: ${report.env_file_exists}`);
  console.log(`strict_live_mode: ${report.strict_live_mode}`);
  console.log(`run_mode: ${report.run_mode}`);
  console.log(`can_start_analysis: ${report.can_start_analysis}`);
  console.log("");

  console.log("-- 检查明细 --");
  report.checks.forEach((item) => {
    const required = item.required ? "required" : "optional";
    const note = item.note ? ` | ${item.note}` : "";
    console.log(`[${yesNo(item.passed)}] ${item.id} (${required})${note}`);
  });

  console.log("");
  console.log("-- 下一步动作 --");
  report.next_actions.forEach((x) => {
    console.log(`- ${x}`);
  });

  if (report.blocking_count > 0) {
    process.exitCode = 1;
  } else {
    console.log("\n所有必填项已就绪，可以进入真实AI模式。\n");
  }
}

main();
