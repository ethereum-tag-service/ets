type LabelNames = readonly string[];
type LabelRecord<T extends LabelNames> = T extends readonly [] ? Record<never, never> : Record<T[number], string>;

interface MetricRenderer {
  render(): string[];
  reset(): void;
}

export const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

function escapeHelp(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");
}

function escapeLabelValue(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll('"', '\\"');
}

function formatMetricValue(value: number): string {
  if (!Number.isFinite(value)) {
    return value > 0 ? "+Inf" : "-Inf";
  }

  return Number.isInteger(value) ? value.toString() : value.toPrecision(16).replace(/\.?0+$/, "");
}

function normalizeLabels<T extends LabelNames>(labelNames: T, labels: LabelRecord<T>): { key: string; text: string } {
  if (labelNames.length === 0) {
    return { key: "", text: "" };
  }

  const labelValues = labels as Record<string, string>;
  const values = labelNames.map((name) => String(labelValues[name]));
  const text = `{${labelNames.map((name, index) => `${name}="${escapeLabelValue(values[index]!)}"`).join(",")}}`;
  return { key: values.join("\u0000"), text };
}

export class Registry {
  readonly contentType = PROMETHEUS_CONTENT_TYPE;
  private readonly metrics: MetricRenderer[] = [];

  register(metric: MetricRenderer): void {
    this.metrics.push(metric);
  }

  metricsText(): string {
    return this.metrics
      .flatMap((metric) => metric.render())
      .join("\n")
      .concat("\n");
  }

  reset(): void {
    for (const metric of this.metrics) {
      metric.reset();
    }
  }
}

abstract class BaseMetric<T extends LabelNames> implements MetricRenderer {
  protected readonly samples = new Map<string, { labelsText: string }>();

  protected constructor(
    protected readonly registry: Registry,
    protected readonly name: string,
    protected readonly help: string,
    protected readonly type: "counter" | "gauge" | "histogram",
    protected readonly labelNames: T,
  ) {
    registry.register(this);
  }

  protected resolveLabels(labels: LabelRecord<T>): { key: string; labelsText: string } {
    const normalized = normalizeLabels(this.labelNames, labels);
    return { key: normalized.key, labelsText: normalized.text };
  }

  protected renderHeader(): string[] {
    return [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} ${this.type}`];
  }

  abstract render(): string[];

  reset(): void {
    this.samples.clear();
  }
}

export class Counter<T extends LabelNames> extends BaseMetric<T> {
  private readonly values = new Map<string, number>();

  constructor(registry: Registry, name: string, help: string, labelNames: T) {
    super(registry, name, help, "counter", labelNames);
  }

  inc(labels: LabelRecord<T>, value = 1): void {
    if (value < 0) {
      throw new Error(`Counter ${this.name} cannot be decremented`);
    }

    const resolved = this.resolveLabels(labels);
    this.samples.set(resolved.key, { labelsText: resolved.labelsText });
    this.values.set(resolved.key, (this.values.get(resolved.key) ?? 0) + value);
  }

  render(): string[] {
    const lines = this.renderHeader();
    for (const [key, value] of this.values.entries()) {
      const labelsText = this.samples.get(key)?.labelsText ?? "";
      lines.push(`${this.name}${labelsText} ${formatMetricValue(value)}`);
    }
    return lines;
  }

  override reset(): void {
    super.reset();
    this.values.clear();
  }
}

export class Gauge<T extends LabelNames> extends BaseMetric<T> {
  private readonly values = new Map<string, number>();

  constructor(registry: Registry, name: string, help: string, labelNames: T) {
    super(registry, name, help, "gauge", labelNames);
  }

  set(labels: LabelRecord<T>, value: number): void {
    const resolved = this.resolveLabels(labels);
    this.samples.set(resolved.key, { labelsText: resolved.labelsText });
    this.values.set(resolved.key, value);
  }

  inc(labels: LabelRecord<T>, value = 1): void {
    const resolved = this.resolveLabels(labels);
    this.samples.set(resolved.key, { labelsText: resolved.labelsText });
    this.values.set(resolved.key, (this.values.get(resolved.key) ?? 0) + value);
  }

  render(): string[] {
    const lines = this.renderHeader();
    for (const [key, value] of this.values.entries()) {
      const labelsText = this.samples.get(key)?.labelsText ?? "";
      lines.push(`${this.name}${labelsText} ${formatMetricValue(value)}`);
    }
    return lines;
  }

  override reset(): void {
    super.reset();
    this.values.clear();
  }
}

interface HistogramSample {
  bucketCounts: number[];
  count: number;
  sum: number;
  labelsText: string;
}

export class Histogram<T extends LabelNames> extends BaseMetric<T> {
  private readonly buckets: readonly number[];
  private readonly values = new Map<string, HistogramSample>();

  constructor(registry: Registry, name: string, help: string, labelNames: T, buckets: readonly number[]) {
    super(registry, name, help, "histogram", labelNames);
    this.buckets = [...buckets].sort((left, right) => left - right);
  }

  observe(labels: LabelRecord<T>, value: number): void {
    const resolved = this.resolveLabels(labels);
    const sample =
      this.values.get(resolved.key) ??
      ({
        bucketCounts: this.buckets.map(() => 0),
        count: 0,
        sum: 0,
        labelsText: resolved.labelsText,
      } satisfies HistogramSample);

    for (let index = 0; index < this.buckets.length; index += 1) {
      if (value <= this.buckets[index]!) {
        sample.bucketCounts[index] += 1;
      }
    }

    sample.count += 1;
    sample.sum += value;
    sample.labelsText = resolved.labelsText;
    this.values.set(resolved.key, sample);
  }

  render(): string[] {
    const lines = this.renderHeader();

    for (const sample of this.values.values()) {
      for (let index = 0; index < this.buckets.length; index += 1) {
        lines.push(
          `${this.name}_bucket${mergeLabels(sample.labelsText, "le", formatMetricValue(this.buckets[index]!))} ${formatMetricValue(sample.bucketCounts[index]!)}`,
        );
      }

      lines.push(
        `${this.name}_bucket${mergeLabels(sample.labelsText, "le", "+Inf")} ${formatMetricValue(sample.count)}`,
      );
      lines.push(`${this.name}_sum${sample.labelsText} ${formatMetricValue(sample.sum)}`);
      lines.push(`${this.name}_count${sample.labelsText} ${formatMetricValue(sample.count)}`);
    }

    return lines;
  }

  override reset(): void {
    super.reset();
    this.values.clear();
  }
}

function mergeLabels(labelsText: string, name: string, value: string): string {
  const suffix = `${name}="${escapeLabelValue(value)}"`;
  if (!labelsText) {
    return `{${suffix}}`;
  }

  return `${labelsText.slice(0, -1)},${suffix}}`;
}
