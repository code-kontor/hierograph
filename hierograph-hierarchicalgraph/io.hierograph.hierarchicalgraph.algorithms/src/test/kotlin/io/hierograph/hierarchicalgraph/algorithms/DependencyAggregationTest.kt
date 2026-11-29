/*
 * Copyright 2026 Gerd Wuetherich
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package io.hierograph.hierarchicalgraph.algorithms

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test

class DependencyAggregationTest {

    private lateinit var g: AlgorithmTestGraph

    @BeforeEach
    fun setup() { g = AlgorithmTestGraph() }

    @Test
    fun `computeAdjacencyMatrix has correct dimensions`() {
        val matrix = DependencyAggregation.computeAdjacencyMatrix(g.nodes, g.hierarchy)
        assertThat(matrix.size).isEqualTo(8)
        for (row in matrix) {
            assertThat(row.size).isEqualTo(8)
        }
    }

    @Test
    fun `computeAdjacencyMatrix has correct weights`() {
        val matrix = DependencyAggregation.computeAdjacencyMatrix(g.nodes, g.hierarchy)
        // n1 -> n2 (index 1 -> 2)
        assertThat(matrix[1][2]).isEqualTo(1)
        // n2 -> n3 (index 2 -> 3)
        assertThat(matrix[2][3]).isEqualTo(1)
        // n0 has no outgoing
        for (j in g.nodes.indices) {
            assertThat(matrix[0][j]).isEqualTo(0)
        }
    }

    @Test
    fun `computeAdjacencyMatrix charges each dependency the given weight`() {
        val plain = DependencyAggregation.computeAdjacencyMatrix(g.nodes, g.hierarchy)
        val tripled = DependencyAggregation.computeAdjacencyMatrix(g.nodes, g.hierarchy) { it.weight * 3 }
        val none = DependencyAggregation.computeAdjacencyMatrix(g.nodes, g.hierarchy) { 0 }
        for (i in g.nodes.indices) for (j in g.nodes.indices) {
            assertThat(tripled[i][j]).isEqualTo(plain[i][j] * 3)
            assertThat(none[i][j]).isEqualTo(0)
        }
    }

    @Test
    fun `computeAdjacencyMatrix diagonal is zero`() {
        val matrix = DependencyAggregation.computeAdjacencyMatrix(g.nodes, g.hierarchy)
        for (i in g.nodes.indices) {
            assertThat(matrix[i][i]).isEqualTo(0)
        }
    }

    @Test
    fun `computeAdjacencyList has correct dimensions`() {
        val adjList = DependencyAggregation.computeAdjacencyList(g.nodes, g.hierarchy)
        assertThat(adjList.size).isEqualTo(8)
    }

    @Test
    fun `computeAdjacencyList n0 has no neighbors`() {
        val adjList = DependencyAggregation.computeAdjacencyList(g.nodes, g.hierarchy)
        assertThat(adjList[0]).isEmpty()
    }

    @Test
    fun `computeAdjacencyList n1 has one neighbor (n2)`() {
        val adjList = DependencyAggregation.computeAdjacencyList(g.nodes, g.hierarchy)
        // n1 is index 1, n2 is index 2
        assertThat(adjList[1]).hasSize(1)
        assertThat(adjList[1][0]).isEqualTo(2)
    }

    @Test
    fun `computeAdjacencyList n4 has one neighbor (n5)`() {
        val adjList = DependencyAggregation.computeAdjacencyList(g.nodes, g.hierarchy)
        // n4 is index 4, n5 is index 5
        assertThat(adjList[4]).hasSize(1)
        assertThat(adjList[4][0]).isEqualTo(5)
    }

    @Test
    fun `computePairwiseAggregation returns one edge per coupled pair, no self-loops`() {
        val edges = DependencyAggregation.computePairwiseAggregation(g.nodes, g.hierarchy)
        // n1→n2, n2→n3, n3→n1, n4→n5, n6→n7, n7→n6
        assertThat(edges.map { it.fromIndex to it.toIndex })
            .containsExactlyInAnyOrder(1 to 2, 2 to 3, 3 to 1, 4 to 5, 6 to 7, 7 to 6)
        assertThat(edges).noneMatch { it.fromIndex == it.toIndex }
    }

    @Test
    fun `computePairwiseAggregation carries weight, type-pair count, and a contributing edge`() {
        val edges = DependencyAggregation.computePairwiseAggregation(g.nodes, g.hierarchy)
        val n1ToN2 = edges.single { it.fromIndex == 1 && it.toIndex == 2 }
        assertThat(n1ToN2.weight).isEqualTo(1)
        assertThat(n1ToN2.typePairCount).isEqualTo(1)
    }
}
