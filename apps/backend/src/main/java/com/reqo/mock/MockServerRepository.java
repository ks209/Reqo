package com.reqo.mock;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;

interface MockServerRepository extends Repository<MockServer, String> {

    MockServer save(MockServer server);

    Optional<MockServer> findById(String id);

    @Query("select m from MockServer m where m.projectId = :projectId order by m.createdAt, m.id")
    List<MockServer> findByProject(String projectId);

    void delete(MockServer server);
}
