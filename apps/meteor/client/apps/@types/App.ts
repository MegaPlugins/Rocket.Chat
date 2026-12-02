/**
 * Runtime app metadata exposed by the Community Apps Engine.
 * Marketplace-only commercial metadata is intentionally not represented.
 */
export type App = {
	id: string;
	name: string;
	private?: boolean;
	installed?: boolean;
	status?: string;
	version?: string;
	[key: string]: any;
};
