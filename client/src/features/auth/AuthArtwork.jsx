import { Brand } from '../../components/ui';

/** Keep the approved pearl orbital scene decorative and independent from the authentication form. */
export function AuthArtwork({ invite }) {
  return (
    <section className="auth-art" aria-label="About HireOrbit">
      <Brand />
      <div className="auth-art-copy">
        <h2>
          {invite ? (
            <>
              You’re invited
              <br />
              to HireOrbit.
            </>
          ) : (
            <>
              Your next
              <br />
              move, in view.
            </>
          )}
        </h2>
      </div>
      <div className="auth-sculpture" aria-hidden="true">
        <div className="sculpture-shadow" />
        <div className="sculpture-orbit sculpture-orbit-back" />
        <div className="sculpture-sphere" />
        <div className="sculpture-orbit sculpture-orbit-front" />
      </div>
    </section>
  );
}
