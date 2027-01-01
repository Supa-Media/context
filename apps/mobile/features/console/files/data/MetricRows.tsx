import type { ComponentProps } from "react";
import { MetricRows as Rows, type RowDrawing } from "@context/metrics/screens";
import { useColors } from "../../../design/theme";
import { FileGlyph } from "./Marks";
import { Spark } from "./Parts";
import type { MetricView } from "./views";

function FileMark() {
  return <FileGlyph size={16} color={useColors().accent} />;
}

const draw: RowDrawing<MetricView> = {
  trend: (metric, compact) => <Spark series={metric.series} target={metric.target} compact={compact} />,
  fileMark: () => <FileMark />,
};

export function MetricRows(props: Omit<ComponentProps<typeof Rows<MetricView>>, "draw">) {
  return <Rows {...props} draw={draw} />;
}
