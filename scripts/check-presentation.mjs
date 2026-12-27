/** Check the package as a host sees it, without executing the plugin or contacting a provider. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexPresentation } from "@we-the-rebel-alliance/plugin-contract/kit";
import {
	connectionCard,
	connectionPage,
	connectionView,
} from "@we-the-rebel-alliance/plugin-contract/presentation";

const root = process.cwd();
const scenarios = JSON.parse(
	readFileSync(join(root, "fixtures", "presentation.json"), "utf8"),
);
const out = mkdtempSync(join(realpathSync(tmpdir()), "plugin-presentation-"));
try {
	const packed = execFileSync(
		"npm",
		["pack", "--ignore-scripts", "--json", "--pack-destination", out],
		{ encoding: "utf8", cwd: root },
	);
	const [{ filename }] = JSON.parse(packed);
	execFileSync("tar", ["-xzf", join(out, filename), "-C", out]);
	const dir = join(out, "package");
	const { name, version, presentation, artwork } = indexPresentation(dir);
	assert.equal(version, "0.0.0-beta.1");
	assert.equal(presentation.schemaVersion, 1);
	assert.equal(presentation.provider.id, "notion");
	const resolve = createRequire(join(dir, "package.json")).resolve;
	for (const file of ["package.json", "presentation.v1.json"]) {
		assert.equal(resolve(name + "/" + file), join(dir, file));
	}
	const icons = { "icon.svg": "image/svg+xml", "icon-128.png": "image/png", "icon-256.png": "image/png" };
	for (const [file, type] of Object.entries(icons)) {
		const path = resolve(name + "/" + file);
		assert.equal(path, join(dir, "assets", file));
		assert.ok(artwork.some((icon) => icon.src === "assets/" + file && icon.type === type));
	}
	const bytes = readFileSync(resolve(name + "/icon-128.png"));
	const providerIcon = "data:image/png;base64," + bytes.toString("base64");
	const pageFor = (scenario) => connectionPage({ presentation, providerIcon, ...scenario });
	const neutralInput = { presentation, providerIcon, ...scenarios.neutral };
	const alternateInput = { presentation, providerIcon, ...scenarios.alternateBrand };
	const neutral = pageFor(scenarios.neutral);
	const alternate = pageFor(scenarios.alternateBrand);
	assert.match(neutral, /Connect Notion/);
	assert.match(neutral, /default/);
	assert.match(neutral, /Use Notion tools with your workspace permissions/);
	assert.doesNotMatch(neutral, /Sample Studio|<script|<form|<a /);
	assert.doesNotMatch(neutral, /fonts\.googleapis\.com/);
	assert.match(alternate, /Sample Studio/);
	assert.match(alternate, /Connect Notion · Sample Studio/);
	assert.match(alternate, /--accent:#3454bc/i);
	assert.match(connectionCard(alternateInput, "Review access"), /<button type="button"[^>]*>Review access<\/button>/);

	const review = connectionView({
		...neutralInput,
		scopes: [...scenarios.requestedScopes, "unknown:scope"],
	});
	assert.equal(review.stage, "review");
	assert.equal(review.access.find((entry) => entry.scope === "default")?.description,
		presentation.connection.scopeDescriptions.default);
	assert.equal(review.access.find((entry) => entry.scope === "unknown:scope")?.description, "unknown:scope");
	assert.equal(connectionView({ ...neutralInput, stage: "connected" }).stage, "verifying");
	assert.equal(connectionView({ ...neutralInput, stage: "received" }).stage, "received");

	const connected = connectionView({
		...neutralInput,
		stage: "connected",
		target: scenarios.target,
		observation: { ...scenarios.observation, target: scenarios.target },
	});
	assert.equal(connected.stage, "connected");
	assert.deepEqual(connected.access.map((entry) => entry.scope), ["default"]);

	for (const wrong of [scenarios.wrongAccountObservation, scenarios.wrongAliasObservation]) {
		const input = {
			...neutralInput,
			stage: "connected",
			target: scenarios.target,
			observation: wrong,
			title: "Connected",
			body: "Ready",
		};
		const view = connectionView(input);
		assert.equal(view.stage, "failed");
		assert.equal(view.account, undefined);
		assert.deepEqual(view.access, []);
		assert.doesNotMatch(pageFor(input), /Ready|person-personal|ws-personal/);
		assert.doesNotMatch(connectionCard(input, "Continue"), /<button|Continue/);
	}
} finally {
	rmSync(out, { recursive: true, force: true });
}
