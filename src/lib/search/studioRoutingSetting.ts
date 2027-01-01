/** Off by default, so a search API without `studio_routing` never receives the field. Set it on
 *  only after the API that serves the field is live there, and turn it off before rolling the API
 *  back past that change. */
export const studioRoutingEnabled = (): boolean =>
    ['true', '1', 'on', 'yes'].includes(
        process.env.STUDIO_ROUTING_ENABLED?.trim().toLowerCase() ?? '',
    );

/** `routing=off` in the URL opts a run out. */
export const optsIntoStudioRouting = ({
    enabled,
    routingOff,
}: {
    enabled: boolean;
    routingOff: boolean;
}): boolean => enabled && !routingOff;
