import type { AboutView } from './swaps';

const show = (v: string | null) => v || <span className="muted">Not answered</span>;

/** What someone told their maker: Pinterest, favorite designers and colors, treats, allergies, pets and dislikes. */
export function AboutDetails({ about }: { about: AboutView }) {
  return (
    <dl className="details">
      <dt>Pinterest</dt>
      <dd>
        {about.pinterestUrl ? (
          <a href={about.pinterestUrl} target="_blank" rel="noreferrer">
            {about.pinterest}
          </a>
        ) : (
          <span className="muted">Not on Pinterest</span>
        )}
      </dd>
      <dt>Favorite fabric designers</dt>
      <dd>{show(about.fabricDesigners)}</dd>
      <dt>Favorite pattern designers or patterns</dt>
      <dd>{show(about.patternDesigners)}</dd>
      <dt>Favorite colors</dt>
      <dd>{show(about.favoriteColors)}</dd>
      <dt>Favorite sweet treats</dt>
      <dd>{show(about.favoriteTreat)}</dd>
      <dt>Allergies</dt>
      <dd>{show(about.allergies)}</dd>
      <dt>Pets</dt>
      <dd>{show(about.pets)}</dd>
      <dt>Sewing machine</dt>
      <dd>{about.sewingMachine || <span className="muted">Not given</span>}</dd>
      <dt>Doesn't want</dt>
      <dd>{show(about.dislikes)}</dd>
    </dl>
  );
}
