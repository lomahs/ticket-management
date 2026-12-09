package tracker.application.devices;

import java.util.List;
import java.util.Optional;

import tracker.domain.devices.Borrowing;

public interface BorrowingRepository {
    /** Newest request first. */
    List<Borrowing> findAll();

    List<Borrowing> findByDevice(long deviceId);

    Optional<Borrowing> findById(long id);

    /** Adds the borrowing when its id is 0, else replaces it; returns the id. */
    long save(Borrowing b);
}
