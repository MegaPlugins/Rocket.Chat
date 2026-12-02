export type SeatCapProps = {
	maxActiveUsers: number;
	activeUsers: number;
	reload: () => void;
};

/** FansClube has no per-seat or active-user cap. */
export const useSeatsCap = (): SeatCapProps => ({
	maxActiveUsers: Number.POSITIVE_INFINITY,
	activeUsers: 0,
	reload: () => undefined,
});
