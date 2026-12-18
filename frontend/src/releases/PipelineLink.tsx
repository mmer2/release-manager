import type { RunbookStep } from "./api";

/** Only a Deploy step whose component deploys through an Azure DevOps pipeline has a run to link. */
export function takesPipelineUrl(step: RunbookStep): boolean {
  return step.component?.deployment_method === "azure_devops_pipeline";
}

/** An arrow leaving a box: the link opens somewhere else. */
function ExternalMark() {
  return (
    <svg
      className="step-pipeline-mark"
      aria-hidden="true"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      <path d="M5 2.25H3A.75.75 0 0 0 2.25 3v6c0 .41.34.75.75.75h6c.41 0 .75-.34.75-.75V7" />
      <path d="M7 2.25h2.75V5" />
      <path d="M9.5 2.5 5.75 6.25" />
    </svg>
  );
}

/**
 * On the title line of an Azure DevOps Deploy step: the destination's pipeline run, opened in a
 * new tab so the runbook stays where it was, or a quiet note that none has been added yet.
 */
export function PipelineLink({
  step,
  destinationLabel,
}: {
  step: RunbookStep;
  destinationLabel: string;
}) {
  if (!takesPipelineUrl(step)) return null;
  if (!step.pipeline_url) {
    return <span className="step-pipeline-missing">No pipeline link</span>;
  }
  return (
    <a
      className="step-pipeline-link"
      href={step.pipeline_url}
      target="_blank"
      rel="noopener noreferrer"
      // Starts with the visible text, so voice control finds it by what it says (WCAG 2.5.3).
      aria-label={`Open pipeline for ${step.title}, ${destinationLabel}, in Azure DevOps (opens in a new tab)`}
    >
      Open pipeline
      <ExternalMark />
    </a>
  );
}
